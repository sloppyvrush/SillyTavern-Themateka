// Общие счётчики тем: лайки и скачивания для сайта и расширения.
//
// Безопасность и честность:
// - принимаем только id тем, которые реально есть в каталоге;
// - анонимный clientId (случайный UUID из браузера) хранится только в виде HMAC-хэша с секретной солью,
//   IP-адреса не сохраняются вообще;
// - один лайк на clientId на тему (повторный запрос снимает лайк), одно скачивание на clientId на тему за 24 часа;
// - дополнительный лимит действий с одного IP в час (в памяти, без записи на диск);
// - тело запроса не больше 1 КБ, только JSON, значения строго проверяются;
// - запись на диск атомарно (tmp + rename), с отложенным сохранением.

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,95}$/i;
const CLIENT_RE = /^[a-z0-9-]{16,64}$/i;
const DOWNLOAD_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_BODY = 1024;

export function createStatsStore({ dataDir, salt = '', getValidThemeIds, now = () => Date.now(), ipActionsPerHour = 120 }) {
    const filePath = path.join(dataDir, 'stats.json');
    let state = { version: 1, salt: '', themes: {} };
    let loaded = false;
    let saveTimer = null;
    const ipBuckets = new Map();

    function load() {
        if (loaded) return;
        loaded = true;
        try {
            const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (raw && typeof raw === 'object' && raw.themes && typeof raw.themes === 'object') state = raw;
        } catch {
            /* файла ещё нет */
        }
        if (!state.salt) state.salt = salt || crypto.randomBytes(24).toString('hex');
        if (salt) state.salt = salt;
    }

    function scheduleSave() {
        if (saveTimer) return;
        saveTimer = setTimeout(async () => {
            saveTimer = null;
            await flush();
        }, 800);
        saveTimer.unref?.();
    }

    async function flush() {
        load();
        await fsp.mkdir(dataDir, { recursive: true });
        const tmp = `${filePath}.${process.pid}.tmp`;
        await fsp.writeFile(tmp, JSON.stringify(state), 'utf8');
        await fsp.rename(tmp, filePath);
    }

    function keyFor(clientId) {
        return crypto.createHmac('sha256', state.salt).update(String(clientId)).digest('base64url').slice(0, 22);
    }

    function entry(themeId) {
        if (!state.themes[themeId]) state.themes[themeId] = { likes: 0, downloads: 0, likedBy: {}, downloadedBy: {} };
        const e = state.themes[themeId];
        e.likedBy ||= {};
        e.downloadedBy ||= {};
        return e;
    }

    function ipAllowed(ip) {
        const t = now();
        let b = ipBuckets.get(ip);
        if (!b || t >= b.resetAt) {
            b = { count: 0, resetAt: t + 60 * 60 * 1000 };
            ipBuckets.set(ip, b);
        }
        b.count += 1;
        if (ipBuckets.size > 20000) {
            for (const [k, v] of ipBuckets) if (t >= v.resetAt) ipBuckets.delete(k);
        }
        return b.count <= ipActionsPerHour;
    }

    async function validate(themeId, clientId) {
        if (typeof themeId !== 'string' || !ID_RE.test(themeId)) return 'bad themeId';
        if (typeof clientId !== 'string' || !CLIENT_RE.test(clientId)) return 'bad clientId';
        const ids = await getValidThemeIds();
        if (!ids.has(themeId)) return 'unknown theme';
        return '';
    }

    /** Публичная сводка: только числа, никаких ключей. */
    async function summary() {
        load();
        const ids = await getValidThemeIds();
        const out = {};
        for (const id of ids) {
            const e = state.themes[id];
            out[id] = { likes: e?.likes || 0, downloads: e?.downloads || 0 };
        }
        return out;
    }

    async function liked(clientId) {
        load();
        if (typeof clientId !== 'string' || !CLIENT_RE.test(clientId)) return [];
        const k = keyFor(clientId);
        return Object.entries(state.themes)
            .filter(([, e]) => e.likedBy && e.likedBy[k])
            .map(([id]) => id);
    }

    async function like({ themeId, clientId, like = true, ip = '' }) {
        load();
        const err = await validate(themeId, clientId);
        if (err) return { ok: false, status: 400, error: err };
        if (!ipAllowed(ip)) return { ok: false, status: 429, error: 'Too Many Requests' };
        const e = entry(themeId);
        const k = keyFor(clientId);
        const has = Boolean(e.likedBy[k]);
        if (like && !has) {
            e.likedBy[k] = Math.floor(now() / 1000);
            e.likes += 1;
            scheduleSave();
        } else if (!like && has) {
            delete e.likedBy[k];
            e.likes = Math.max(0, e.likes - 1);
            scheduleSave();
        }
        return { ok: true, themeId, likes: e.likes, downloads: e.downloads, liked: Boolean(e.likedBy[k]) };
    }

    async function download({ themeId, clientId, ip = '' }) {
        load();
        const err = await validate(themeId, clientId);
        if (err) return { ok: false, status: 400, error: err };
        if (!ipAllowed(ip)) return { ok: false, status: 429, error: 'Too Many Requests' };
        const e = entry(themeId);
        const k = keyFor(clientId);
        const last = Number(e.downloadedBy[k] || 0) * 1000;
        if (!last || now() - last > DOWNLOAD_WINDOW_MS) {
            e.downloadedBy[k] = Math.floor(now() / 1000);
            e.downloads += 1;
            scheduleSave();
        }
        return { ok: true, themeId, likes: e.likes, downloads: e.downloads };
    }

    return { summary, liked, like, download, flush, _state: () => state };
}

/** Читает тело запроса как JSON с жёстким лимитом размера. */
export function readJsonBody(req, limit = MAX_BODY) {
    return new Promise((resolve, reject) => {
        const ct = String(req.headers['content-type'] || '');
        if (!ct.includes('application/json') && !ct.includes('text/plain')) {
            reject(Object.assign(new Error('Unsupported Media Type'), { status: 415 }));
            return;
        }
        let size = 0;
        const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > limit) {
                reject(Object.assign(new Error('Payload Too Large'), { status: 413 }));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => {
            try {
                const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
                if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('bad');
                resolve(v);
            } catch {
                reject(Object.assign(new Error('Invalid JSON'), { status: 400 }));
            }
        });
        req.on('error', reject);
    });
}
