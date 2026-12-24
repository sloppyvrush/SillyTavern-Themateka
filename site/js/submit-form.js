// Тематека · общая форма «Предложить тему» (заявка v2).
// Одна логика для сайта (#submit), Telegram Mini App (miniapp/) и вкладки расширения «+ Предложить тему».
// Безопасность: 0 eval, 0 инлайн-обработчиков, весь пользовательский текст через escapeHtml,
// цвета только #rrggbb, картинки превью — только blob: URL собственных файлов.

import {
    escapeHtml,
    sanitizeStThemeObject,
    normalizeCreatorUrl,
    isTelegramUrl,
    DEFAULT_CATEGORIES,
} from '../lib/security.js';
import { SUBMIT_CONFIG } from './submit-config.js';

const esc = escapeHtml;

export const SUBMIT_SOURCES = ['site', 'extension', 'miniapp'];

export const BASE_COLORS = [
    { id: 'red', label: 'Красный', hex: '#cf3e3e' },
    { id: 'amber', label: 'Янтарный', hex: '#df943a' },
    { id: 'blue', label: 'Голубой', hex: '#4b8fd2' },
    { id: 'purple', label: 'Фиолетовый', hex: '#9c64df' },
    { id: 'green', label: 'Зелёный', hex: '#3ba66b' },
    { id: 'dark', label: 'Тёмный', hex: '#1d2028' },
    { id: 'light', label: 'Светлый', hex: '#f3ece0' },
    { id: 'multicolor', label: 'Разноцветный', hex: '#c86fb0', swatch: 'linear-gradient(135deg, #cf3e3e 0%, #df943a 35%, #3ba66b 68%, #4b8fd2 100%)' },
];

export const PREVIEW_KINDS = [
    { id: 'desktop', label: 'ПК' },
    { id: 'mobile', label: 'Телефон' },
    { id: 'other', label: 'Другое' },
];
const KIND_IDS = PREVIEW_KINDS.map(k => k.id);

export const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
export const VIDEO_MIME = ['video/mp4', 'video/webm'];
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;
const VIDEO_EXT_RE = /\.(?:mp4|webm)$/i;
const ID_RE = /^[a-z0-9][a-z0-9-_]{1,39}$/;
const VARIANT_PALETTE = ['#c93b3b', '#4b8fd2', '#3ba66b', '#9c64df', '#df943a', '#eb5e91'];

export const MAX_CUSTOM_CATEGORIES = 5;
export const MAX_CUSTOM_COLORS = 6;

let seq = 0;
const uid = prefix => `${prefix}${Date.now().toString(36)}${(++seq).toString(36)}`;

/* ------------------------------------------------------------------ */
/* Чистые помощники (их же гоняют автотесты в Node)                    */
/* ------------------------------------------------------------------ */

export function formatBytes(n) {
    const v = Number(n) || 0;
    if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(v >= 10 * 1024 * 1024 ? 0 : 1)} МБ`;
    if (v >= 1024) return `${Math.round(v / 1024)} КБ`;
    return `${v} Б`;
}

function cleanText(value, max) {
    return String(value ?? '')
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
}

function cleanMultiline(value, max) {
    return String(value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, max);
}

/** `#abc` / `abc` / `#AABBCC` → `#aabbcc`; всё прочее → ''. */
export function normalizeHex(value) {
    let s = String(value ?? '').trim().toLowerCase();
    if (!s) return '';
    if (!s.startsWith('#')) s = `#${s}`;
    if (/^#[0-9a-f]{3}$/.test(s)) s = `#${s.slice(1).split('').map(c => c + c).join('')}`;
    return /^#[0-9a-f]{6}$/.test(s) ? s : '';
}

/** Ссылка на ТГК: `@x` / `t.me/x` / `http(s)://t.me/x` → `https://t.me/x` (или проверенный https-адрес канала). */
export function normalizeTgChannel(raw) {
    const s = String(raw ?? '').trim().replace(/^http:\/\/((?:t|telegram)\.me\/)/i, 'https://$1');
    if (!s) return '';
    const url = normalizeCreatorUrl(s);
    return url.replace(/^https:\/\/telegram\.me\//i, 'https://t.me/');
}

/** Контакт автора: `@nick` / `nick` / `t.me/nick` → `@nick` (правила ников Telegram: 5–32 символа). */
export function normalizeContact(raw) {
    const s = String(raw ?? '')
        .trim()
        .replace(/^(?:https?:\/\/)?(?:t|telegram)\.me\//i, '')
        .replace(/^@+/, '')
        .replace(/\/+$/, '');
    return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s) ? `@${s}` : '';
}

/**
 * Безопасно декодирует полезную нагрузку подписанного токена Mini App `rt1.<base64url>.<hmac>`.
 * Подпись и срок жизни проверяет сервер; клиент достаёт `{ uid, un, fn }` для бейджа и автозаполнения.
 * @param {string} token
 * @returns {{ uid: number, un: string, fn: string } | null}
 */
export function parseMiniAppToken(token) {
    if (typeof token !== 'string') return null;
    const trimmed = token.trim();
    if (!trimmed.startsWith('rt1.')) return null;
    const parts = trimmed.split('.');
    if (parts.length !== 3 || parts[0] !== 'rt1') return null;
    const [, payloadB64, sig] = parts;
    if (!/^[A-Za-z0-9_-]{4,2048}$/.test(payloadB64) || !/^[0-9a-f]{16,128}$/i.test(sig)) return null;
    try {
        const padLen = (4 - (payloadB64.length % 4)) % 4;
        const b64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const jsonStr = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        const data = JSON.parse(jsonStr);
        if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
        const uid = Number(data.uid);
        if (!Number.isSafeInteger(uid) || uid <= 0) return null;
        const un = cleanText(String(data.un ?? '').replace(/^@+/, ''), 40);
        const fn = cleanText(data.fn ?? '', 64);
        return { uid, un, fn };
    } catch {
        return null;
    }
}

/**
 * Извлекает подписанный токен Mini App `rt1....` сначала из фрагмента `#t=...`,
 * с фолбэком на query `?t=...`, и возвращает очищенные `search` и `hash` для `history.replaceState`.
 * @param {string} [hash]
 * @param {string} [search]
 * @returns {{ token: string, fromHash: boolean, cleanSearch: string, cleanHash: string }}
 */
export function extractMiniAppTokenFromLocation(hash = '', search = '') {
    const rawHash = String(hash || '').replace(/^#/, '');
    const hashParams = new URLSearchParams(rawHash);
    const hashT = (hashParams.get('t') || '').trim();
    const searchParams = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    const searchT = (searchParams.get('t') || '').trim();

    const token = hashT.startsWith('rt1.') ? hashT : searchT.startsWith('rt1.') ? searchT : '';
    const fromHash = Boolean(token && hashT.startsWith('rt1.'));

    if (hashT.startsWith('rt1.')) hashParams.delete('t');
    if (searchT.startsWith('rt1.')) searchParams.delete('t');

    const cleanSearchStr = searchParams.toString();
    const cleanHashStr = hashParams.toString();
    return {
        token,
        fromHash,
        cleanSearch: cleanSearchStr ? `?${cleanSearchStr}` : '',
        cleanHash: cleanHashStr ? `#${cleanHashStr}` : '',
    };
}

/** Базовый id цвета для фильтра витрины по hex перекраса. */
export function guessColorId(hex) {
    const h = normalizeHex(hex);
    if (!h) return 'dark';
    const r = parseInt(h.slice(1, 3), 16) / 255;
    const g = parseInt(h.slice(3, 5), 16) / 255;
    const b = parseInt(h.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (l < 0.17) return 'dark';
    if (l > 0.87) return 'light';
    if (s < 0.18) return l < 0.5 ? 'dark' : 'light';
    let hue;
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
    if (hue < 18 || hue >= 335) return 'red';
    if (hue < 65) return 'amber';
    if (hue < 165) return 'green';
    if (hue < 255) return 'blue';
    return 'purple';
}

export function createVariant(index = 0) {
    return {
        id: uid('v'),
        label: '',
        colorHex: VARIANT_PALETTE[index % VARIANT_PALETTE.length],
        collapsed: false,
        theme: null, // { file, name, size, stName, warnings[], error }
        previews: [], // [{ id, file, name, size, kind, kindTouched, url }]
        splash: null, // { file, name, size, type: 'image'|'video', url }
    };
}

export function createSubmitDraft() {
    return {
        title: '',
        authorName: '',
        authorUrl: '',
        contact: '',
        description: '',
        styles: [],
        customCategories: [],
        colors: [],
        customColors: [],
        animated: false,
        minimalism: false,
        designStyle: 'detailed',
        platform: 'both',
        website: '', // honeypot
        variants: [createVariant(0)],
    };
}

/**
 * Своя категория из чипа «＋». Совпадение с существующей — просто выбирает её.
 * @returns {{ ok: boolean, error?: string, matched?: string }}
 */
export function addCustomCategory(draft, rawLabel, categories = DEFAULT_CATEGORIES) {
    const label = cleanText(rawLabel, 40);
    if (label.length < 2) return { ok: false, error: 'Название категории — хотя бы 2 буквы.' };
    const low = label.toLowerCase();
    const base = (categories || []).find(c => String(c.label).toLowerCase() === low || c.id === low);
    if (base) {
        if (!draft.styles.includes(base.id)) draft.styles.push(base.id);
        return { ok: true, matched: base.id };
    }
    if (draft.customCategories.some(c => c.toLowerCase() === low)) return { ok: false, error: 'Такая категория уже добавлена.' };
    if (draft.customCategories.length >= MAX_CUSTOM_CATEGORIES) {
        return { ok: false, error: `Можно предложить до ${MAX_CUSTOM_CATEGORIES} своих категорий.` };
    }
    draft.customCategories.push(label);
    return { ok: true };
}

export function removeCustomCategory(draft, index) {
    if (index >= 0 && index < draft.customCategories.length) draft.customCategories.splice(index, 1);
}

/**
 * Свой цвет из панели «＋»: название + #rrggbb.
 * @returns {{ ok: boolean, error?: string, matched?: string }}
 */
export function addCustomColor(draft, { label, hex } = {}, colors = BASE_COLORS) {
    const name = cleanText(label, 32);
    const h = normalizeHex(hex);
    if (!name) return { ok: false, error: 'Дай цвету название — например, «Мятный».' };
    if (!h) return { ok: false, error: 'Цвет нужен в формате #rrggbb.' };
    const low = name.toLowerCase();
    const base = (colors || []).find(c => String(c.label).toLowerCase() === low);
    if (base) {
        if (!draft.colors.includes(base.id)) draft.colors.push(base.id);
        return { ok: true, matched: base.id };
    }
    if (draft.customColors.some(c => c.label.toLowerCase() === low || c.hex === h)) return { ok: false, error: 'Такой цвет уже добавлен.' };
    if (draft.customColors.length >= MAX_CUSTOM_COLORS) return { ok: false, error: `Можно добавить до ${MAX_CUSTOM_COLORS} своих цветов.` };
    draft.customColors.push({ label: name, hex: h });
    return { ok: true };
}

export function removeCustomColor(draft, index) {
    if (index >= 0 && index < draft.customColors.length) draft.customColors.splice(index, 1);
}

export function addVariant(draft, limits = SUBMIT_CONFIG.limits) {
    if (draft.variants.length >= limits.maxVariants) return null;
    const v = createVariant(draft.variants.length);
    draft.variants.push(v);
    return v;
}

export function removeVariant(draft, variantId) {
    if (draft.variants.length <= 1) return false;
    const i = draft.variants.findIndex(v => v.id === variantId);
    if (i < 0) return false;
    const [gone] = draft.variants.splice(i, 1);
    revokeVariantUrls(gone);
    return true;
}

function revokeVariantUrls(v) {
    if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function' || !v) return;
    for (const p of v.previews || []) if (p.url) URL.revokeObjectURL(p.url);
    if (v.splash?.url) URL.revokeObjectURL(v.splash.url);
}

function moveItem(arr, index, dir) {
    const j = index + dir;
    if (index < 0 || j < 0 || j >= arr.length) return;
    [arr[index], arr[j]] = [arr[j], arr[index]];
}

function mediaTypeOf(file) {
    const t = String(file?.type || '').toLowerCase();
    const n = String(file?.name || '');
    if (IMAGE_MIME.includes(t) || (!t && IMAGE_EXT_RE.test(n))) return 'image';
    if (VIDEO_MIME.includes(t) || (!t && VIDEO_EXT_RE.test(n))) return 'video';
    return '';
}

/** Ошибка для картинки превью или '' если всё хорошо. */
export function checkPreviewFile(file, limits = SUBMIT_CONFIG.limits) {
    const name = cleanText(file?.name || 'файл', 60);
    if (mediaTypeOf(file) !== 'image') return `«${name}»: превью — только PNG, JPEG или WebP.`;
    if (file.size > limits.maxPreviewBytes) return `«${name}» весит ${formatBytes(file.size)} — превью до ${formatBytes(limits.maxPreviewBytes)}.`;
    if (!file.size) return `«${name}» пустой.`;
    return '';
}

/** Заставка: картинка ≤ 5 МБ или видео mp4/webm ≤ 20 МБ. */
export function checkSplashFile(file, limits = SUBMIT_CONFIG.limits) {
    const name = cleanText(file?.name || 'файл', 60);
    const type = mediaTypeOf(file);
    if (!type) return { type: '', error: `«${name}»: заставка — картинка PNG/JPEG/WebP или видео mp4/webm.` };
    const max = type === 'video' ? limits.maxSplashVideoBytes : limits.maxSplashImageBytes;
    if (file.size > max) return { type, error: `«${name}» весит ${formatBytes(file.size)} — ${type === 'video' ? 'видео' : 'картинка'} заставки до ${formatBytes(max)}.` };
    if (!file.size) return { type, error: `«${name}» пустой.` };
    return { type, error: '' };
}

/**
 * Читает и проверяет theme.json: размер, валидный JSON, объект темы ST, CSS через sanitizeThemeCss.
 * @returns {Promise<{ file: any, name: string, size: number, stName: string, warnings: string[], error: string }>}
 */
export async function readThemeFile(file, limits = SUBMIT_CONFIG.limits) {
    const name = cleanText(file?.name || 'theme.json', 80);
    const base = { file, name, size: Number(file?.size) || 0, stName: '', warnings: [], error: '' };
    if (!file) return { ...base, error: 'Файл темы не выбран.' };
    if (base.size > limits.maxThemeJsonBytes) {
        return { ...base, error: `theme.json весит ${formatBytes(base.size)} — максимум ${formatBytes(limits.maxThemeJsonBytes)}.` };
    }
    const type = String(file.type || '').toLowerCase();
    if (!/\.json$/i.test(name) && type && !type.includes('json')) return { ...base, error: 'Нужен файл .json темы из SillyTavern.' };
    let parsed;
    try {
        parsed = JSON.parse(String(await file.text()).replace(/^\uFEFF/, ''));
    } catch {
        return { ...base, error: 'theme.json не читается — это не валидный JSON.' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ...base, error: 'В theme.json должен лежать объект темы SillyTavern.' };
    }
    if (typeof parsed.name !== 'string' && typeof parsed.custom_css !== 'string' && typeof parsed.main_text_color !== 'string') {
        return { ...base, error: 'Не похоже на тему SillyTavern: нет name / custom_css.' };
    }
    try {
        const { theme, warnings } = sanitizeStThemeObject(parsed, name.replace(/\.json$/i, ''));
        return { ...base, stName: theme.name, warnings };
    } catch (err) {
        return { ...base, error: `theme.json: ${err?.message || err}` };
    }
}

/** Тема, взятая из активной темы Таверны, превращается в такой же файл theme.json. */
export function themeEntryFromObject(themeObj, warnings = []) {
    const json = JSON.stringify(themeObj, null, 2);
    const baseName = cleanText(themeObj?.name || 'theme', 60).replace(/[<>:"/\\|?*]/g, '') || 'theme';
    const fileName = `${baseName}.json`;
    const file = typeof File === 'function' ? new File([json], fileName, { type: 'application/json' }) : new Blob([json], { type: 'application/json' });
    return { file, name: fileName, size: file.size, stName: String(themeObj?.name || baseName), warnings: Array.isArray(warnings) ? warnings : [], error: '' };
}

export function totalUploadBytes(draft) {
    let sum = 0;
    for (const v of draft.variants) {
        sum += Number(v.theme?.size) || 0;
        for (const p of v.previews) sum += Number(p.size) || 0;
        sum += Number(v.splash?.size) || 0;
    }
    return sum;
}

function variantLabel(v, i, count) {
    return cleanText(v.label, 48) || (count > 1 ? `Перекрас ${i + 1}` : 'Основной');
}

/**
 * Полная проверка перед отправкой. Ключи field совпадают с data-tf-key полей формы.
 * @returns {{ ok: boolean, errors: { field: string, message: string }[] }}
 */
export function validateDraft(draft, { source = 'site', limits = SUBMIT_CONFIG.limits } = {}) {
    const errors = [];
    const add = (field, message) => errors.push({ field, message });
    if (!cleanText(draft.title, 96)) add('title', 'Напиши название темы.');
    if (!cleanText(draft.authorName, 64)) add('authorName', 'Напиши, как тебя подписать (имя автора).');
    if (String(draft.authorUrl || '').trim() && !normalizeTgChannel(draft.authorUrl)) {
        add('authorUrl', 'Ссылка на ТГК не распознана — подойдёт @канал, t.me/канал или https://…');
    }
    if (source !== 'miniapp') {
        if (!String(draft.contact || '').trim()) add('contact', 'Укажи свой Telegram-ник (@ник), чтобы лисичка могла ответить.');
        else if (!normalizeContact(draft.contact)) add('contact', 'Ник Telegram: 5–32 символа, латиница, цифры и «_».');
    }
    if (!draft.variants.length) add('variants', 'Нужен хотя бы один перекрас.');
    if (draft.variants.length > limits.maxVariants) add('variants', `Перекрасов — не больше ${limits.maxVariants}.`);
    const many = draft.variants.length > 1;
    draft.variants.forEach((v, i) => {
        const n = `Перекрас ${i + 1}`;
        if (many && !cleanText(v.label, 48)) add(`v:${v.id}:label`, `${n}: дай название (например, «Красный»).`);
        if (!normalizeHex(v.colorHex)) add(`v:${v.id}:hex`, `${n}: цвет нужен в формате #rrggbb.`);
        if (!v.theme) add(`v:${v.id}:theme`, `${n}: прикрепи theme.json.`);
        else if (v.theme.error) add(`v:${v.id}:theme`, `${n}: ${v.theme.error}`);
        if (!v.previews.length) add(`v:${v.id}:previews`, `${n}: добавь хотя бы одно превью.`);
        if (v.previews.length > limits.maxPreviewsPerVariant) add(`v:${v.id}:previews`, `${n}: не больше ${limits.maxPreviewsPerVariant} превью.`);
        for (const p of v.previews) {
            const e = checkPreviewFile(p.file || p, limits);
            if (e) add(`v:${v.id}:previews`, `${n}: ${e}`);
        }
        if (v.splash) {
            const { error } = checkSplashFile(v.splash.file || v.splash, limits);
            if (error) add(`v:${v.id}:splash`, `${n}: ${error}`);
        }
    });
    const total = totalUploadBytes(draft);
    if (total > limits.maxTotalBytes) add('total', `Все файлы вместе весят ${formatBytes(total)} — максимум ${formatBytes(limits.maxTotalBytes)}.`);
    return { ok: errors.length === 0, errors };
}

/** Текстовая часть заявки v2 (поле `meta` multipart). */
export function buildSubmitMeta(draft, { source = 'site' } = {}) {
    const count = draft.variants.length;
    const variants = draft.variants.map((v, i) => {
        const colorHex = normalizeHex(v.colorHex) || '#8a8f9e';
        return {
            label: variantLabel(v, i, count),
            colorHex,
            colors: [guessColorId(colorHex)],
            previews: v.previews.map(p => ({ kind: KIND_IDS.includes(p.kind) ? p.kind : 'other' })),
            splash: v.splash ? { type: v.splash.type === 'video' ? 'video' : 'image' } : null,
        };
    });
    const styles = [...new Set(draft.styles.filter(s => typeof s === 'string' && ID_RE.test(s)))];
    const picked = [...new Set(draft.colors.filter(c => typeof c === 'string' && ID_RE.test(c)))];
    const colors = picked.length ? picked : [...new Set(variants.flatMap(v => v.colors))];
    return {
        title: cleanText(draft.title, 96),
        authorName: cleanText(draft.authorName, 64),
        authorUrl: normalizeTgChannel(draft.authorUrl),
        contact: source === 'miniapp' ? '' : normalizeContact(draft.contact),
        description: cleanMultiline(draft.description, 380),
        styles,
        suggestedCategories: draft.customCategories.map(c => cleanText(c, 40)).filter(Boolean),
        colors,
        customColors: draft.customColors.map(c => ({ label: cleanText(c.label, 32), hex: normalizeHex(c.hex) })).filter(c => c.label && c.hex),
        animated: Boolean(draft.animated),
        minimalism: Boolean(draft.minimalism || draft.designStyle === 'minimal' || styles.includes('minimalism')),
        designStyle: draft.designStyle === 'minimal' || draft.minimalism ? 'minimal' : 'detailed',
        platform: ['desktop', 'mobile', 'both'].includes(draft.platform) ? draft.platform : 'both',
        variants,
    };
}

function safeFileName(name, fallback = 'file') {
    const s = String(name || '')
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}._-]+/gu, '_')
        .replace(/^[._]+/, '')
        .slice(-80);
    return s || fallback;
}

/**
 * multipart/form-data по контракту v2: source, initData, website (honeypot), meta, v{i}_theme, v{i}_preview_{j}, v{i}_splash.
 */
export function buildSubmitFormData(draft, { source = 'site', initData = '', FormDataImpl = globalThis.FormData } = {}) {
    const fd = new FormDataImpl();
    fd.append('source', SUBMIT_SOURCES.includes(source) ? source : 'site');
    fd.append('website', String(draft.website || ''));
    if (initData) fd.append('initData', String(initData));
    fd.append('meta', JSON.stringify(buildSubmitMeta(draft, { source })));
    draft.variants.forEach((v, i) => {
        if (v.theme?.file) fd.append(`v${i}_theme`, v.theme.file, safeFileName(v.theme.name, 'theme.json'));
        v.previews.forEach((p, j) => fd.append(`v${i}_preview_${j}`, p.file, safeFileName(p.name, `preview-${j + 1}.png`)));
        if (v.splash?.file) fd.append(`v${i}_splash`, v.splash.file, safeFileName(v.splash.name, v.splash.type === 'video' ? 'splash.mp4' : 'splash.png'));
    });
    return fd;
}

/** POST через XHR (нужен прогресс загрузки). Никаких cookies. */
export function sendSubmission(url, body, { onProgress, timeoutMs = 180000 } = {}) {
    return new Promise(resolve => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.withCredentials = false;
        xhr.timeout = timeoutMs;
        xhr.upload.addEventListener('progress', e => {
            if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
        });
        xhr.addEventListener('load', () => {
            let data = null;
            try {
                data = JSON.parse(xhr.responseText);
            } catch {
                data = null;
            }
            resolve({ ok: xhr.status >= 200 && xhr.status < 300 && data?.ok === true, status: xhr.status, data });
        });
        xhr.addEventListener('error', () => resolve({ ok: false, status: 0, data: null, network: true }));
        xhr.addEventListener('timeout', () => resolve({ ok: false, status: 0, data: null, timeout: true }));
        xhr.send(body);
    });
}

const TRANSLIT = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
    р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function slugifyTitle(title, fallback = 'community-theme') {
    const s = String(title || '')
        .toLowerCase()
        .split('')
        .map(ch => (ch in TRANSLIT ? TRANSLIT[ch] : ch))
        .join('')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return s.length >= 2 ? s : fallback;
}

async function blobToDataUrl(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}

/** Резервный пакет `theme-pack.json` v2 (если API недоступен) — его можно отправить боту файлом. */
export async function buildThemePackV2(draft, { source = 'site' } = {}) {
    const meta = buildSubmitMeta(draft, { source });
    const variants = [];
    for (const [i, v] of draft.variants.entries()) {
        let stTheme = null;
        if (v.theme?.file && !v.theme.error) {
            try {
                stTheme = JSON.parse(String(await v.theme.file.text()).replace(/^\uFEFF/, ''));
            } catch {
                stTheme = null;
            }
        }
        const previews = [];
        for (const p of v.previews) previews.push({ kind: KIND_IDS.includes(p.kind) ? p.kind : 'other', name: safeFileName(p.name), dataUrl: await blobToDataUrl(p.file) });
        const splash = v.splash ? { type: v.splash.type, name: safeFileName(v.splash.name), dataUrl: await blobToDataUrl(v.splash.file) } : null;
        variants.push({ ...meta.variants[i], themeFileName: v.theme?.name || '', stTheme, previews, splash });
    }
    const { variants: _skip, ...metaOnly } = meta;
    return {
        packFormat: 'themateka-pack/v2',
        exportedAt: new Date().toISOString(),
        source,
        slug: slugifyTitle(meta.title),
        meta: metaOnly,
        variants,
    };
}

/* ------------------------------------------------------------------ */
/* Живое превью карточки                                               */
/* ------------------------------------------------------------------ */

const safeBlob = url => (typeof url === 'string' && /^blob:https?:\/\/[^\s"'<>]+$/i.test(url) ? url : '');

function channelLinkHtml(rawUrl) {
    const url = normalizeTgChannel(rawUrl);
    if (!url) return '';
    const tg = isTelegramUrl(url);
    return `<a class="tf-tgk sttg-tgk-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-sttg-external-link="1" title="${tg ? 'Открыть Telegram-канал автора' : 'Открыть канал автора'}">${tg ? '✈ ТГК ↗' : '✈ Канал ↗'}</a>`;
}

function mergeById(base, extra) {
    const map = new Map();
    for (const item of [...(base || []), ...(extra || [])]) {
        if (!item || typeof item.id !== 'string' || !ID_RE.test(item.id) || !item.label) continue;
        const prev = map.get(item.id);
        map.set(item.id, { ...(prev || {}), ...item, label: cleanText(item.label, 48) });
    }
    return Array.from(map.values());
}

/**
 * HTML живого превью карточки: первый (или выбранный) перекрас + точки цветов всех перекрасов.
 * @param {ReturnType<typeof createSubmitDraft>} draft
 */
export function renderSubmitPreviewHtml(draft, { categories = DEFAULT_CATEGORIES, colors = BASE_COLORS, activeIndex = 0 } = {}) {
    const idx = Math.min(Math.max(0, activeIndex | 0), Math.max(0, draft.variants.length - 1));
    const v = draft.variants[idx] || createVariant(0);
    const desk = v.previews.find(p => p.kind === 'desktop') || v.previews.find(p => p.kind !== 'mobile') || v.previews[0];
    const mob = v.previews.find(p => p.kind === 'mobile' && p !== desk);
    const deskUrl = safeBlob(desk?.url);
    const mobUrl = safeBlob(mob?.url);
    const catLabels = Object.fromEntries((categories || []).map(c => [c.id, c.label]));
    const colorMap = Object.fromEntries((colors || []).map(c => [c.id, c]));
    const tags = [
        ...draft.styles.slice(0, 3).map(s => `<span class="tf-pv-tag">${esc(catLabels[s] || s)}</span>`),
        ...draft.customCategories.slice(0, 2).map(c => `<span class="tf-pv-tag is-new">+ ${esc(c)}</span>`),
    ].join('');
    const palette = [
        ...draft.colors.map(id => colorMap[id]).filter(Boolean).map(c => `<span class="tf-dab" style="--c:${esc(normalizeHex(c.hex) || '#8a8f9e')}" title="${esc(c.label)}"></span>`),
        ...draft.customColors.map(c => `<span class="tf-dab" style="--c:${esc(normalizeHex(c.hex))}" title="${esc(c.label)}"></span>`),
    ].join('');
    const count = draft.variants.length;
    const dots = draft.variants
        .map((x, i) => {
            const label = variantLabel(x, i, count);
            return `<button type="button" class="tf-pv-dot${i === idx ? ' is-on' : ''}" style="--c:${esc(normalizeHex(x.colorHex) || '#8a8f9e')}" data-tf-act="preview-variant" data-idx="${i}" title="${esc(label)}" aria-label="Показать перекрас «${esc(label)}»"></button>`;
        })
        .join('');
    const anySplash = draft.variants.some(x => x.splash);
    const author = cleanText(draft.authorName, 64) || 'Автор';
    return `<article class="tf-pv-card">
        <div class="tf-pv-shot">
            ${deskUrl ? `<img class="tf-pv-pc" src="${esc(deskUrl)}" alt="" />` : '<span class="tf-pv-empty">здесь будет превью ПК</span>'}
            ${mobUrl ? `<span class="tf-pv-phone"><img src="${esc(mobUrl)}" alt="" /></span>` : ''}
            <span class="tf-pv-stamps">
                <span class="tf-stamp tf-stamp-new">новинка!</span>
                ${anySplash ? '<span class="tf-stamp">заставка ▶</span>' : ''}
                <span class="tf-stamp">${draft.animated ? 'анимации' : 'без анимаций'}</span>
            </span>
        </div>
        <div class="tf-pv-body">
            <div class="tf-pv-top">
                <h4 class="tf-pv-title">${esc(cleanText(draft.title, 96) || 'Название твоей темы')}</h4>
                <span class="tf-pv-author"><span class="tf-pv-chip">${esc(author)}</span>${channelLinkHtml(draft.authorUrl)}</span>
            </div>
            <div class="tf-pv-variants">
                <span class="tf-pv-vlabel">${count > 1 ? `${count} перекраса${count > 4 ? 'ов' : ''}, тыкай:` : 'перекрас:'}</span>
                ${dots}
                <span class="tf-pv-vnow">${esc(variantLabel(v, idx, count))}</span>
            </div>
            <p class="tf-pv-desc">${esc(cleanMultiline(draft.description, 380) || 'Здесь появится описание твоей темы.')}</p>
            <div class="tf-pv-meta"><span class="tf-pv-palette">${palette}</span><span class="tf-pv-tags">${tags}</span></div>
        </div>
    </article>`;
}

/**
 * HTML блока живого превью `.tf-side`: на сайте — закреплённая колонка, в компактном мобильном
 * режиме Mini App (`compactMobilePreview`) — аккуратный закрытый спойлер `<details class="tf-pv-fold">`.
 */
export function renderSubmitPreviewSectionHtml(
    draft,
    { categories = DEFAULT_CATEGORIES, colors = BASE_COLORS, activeIndex = 0, compactMobilePreview = false, previewOpen = false } = {}
) {
    const inner = renderSubmitPreviewHtml(draft, { categories, colors, activeIndex });
    if (compactMobilePreview) {
        return `<aside class="tf-side tf-side-compact">
            <details class="tf-pv-fold"${previewOpen ? ' open' : ''}>
                <summary>👁 Посмотреть превью карточки</summary>
                <div class="tf-pv-fold-body" data-tf-part="preview">${inner}</div>
            </details>
        </aside>`;
    }
    return `<aside class="tf-side">
        <div class="tf-side-sticky">
            <span class="tf-eyebrow">живое превью карточки</span>
            <div data-tf-part="preview">${inner}</div>
        </div>
    </aside>`;
}

/* ------------------------------------------------------------------ */
/* Монтирование интерактивной формы                                    */
/* ------------------------------------------------------------------ */

/**
 * @param {HTMLElement} host
 * @param {{
 *   source?: 'site'|'extension'|'miniapp',
 *   draft?: ReturnType<typeof createSubmitDraft>,
 *   categories?: {id:string,label:string}[],
 *   colors?: {id:string,label:string,hex?:string}[],
 *   config?: any,
 *   initData?: string,
 *   telegramUser?: { username?: string, first_name?: string } | null,
 *   hideSubmitButton?: boolean,
 *   compactMobilePreview?: boolean,
 *   submitDisabledReason?: string,
 *   notice?: string,
 *   onGrabActiveTheme?: () => Promise<{ theme: any, warnings?: string[] }>,
 *   notify?: (text: string, kind?: string) => void,
 *   decorate?: (root: HTMLElement, info: { first: boolean }) => void,
 *   onDirtyChange?: (dirty: boolean) => void,
 *   onState?: (state: { sending: boolean, progress: number, done: boolean, ticketId: string, dirty: boolean }) => void,
 * }} [opts]
 */
export function mountSubmitForm(host, opts = {}) {
    const source = SUBMIT_SOURCES.includes(opts.source) ? opts.source : 'site';
    const draft = opts.draft && Array.isArray(opts.draft.variants) && opts.draft.variants.length ? opts.draft : createSubmitDraft();
    let categories = mergeById(DEFAULT_CATEGORIES, opts.categories);
    let colors = mergeById(BASE_COLORS, opts.colors);
    let config = { ...SUBMIT_CONFIG, ...(opts.config || {}) };
    let hideSubmitButton = Boolean(opts.hideSubmitButton);
    const compactMobilePreview = Boolean(opts.compactMobilePreview);
    const limits = () => ({ ...SUBMIT_CONFIG.limits, ...(config.limits || {}) });
    const notify = (text, kind = 'info') => opts.notify?.(text, kind);
    const ui = {
        catOpen: false,
        catText: '',
        colorOpen: false,
        colorLabel: '',
        colorHex: '#7fb7a4',
        inlineError: { cat: '', color: '' },
        errors: [],
        varNotes: {},
        confirmRemove: '',
        sending: false,
        progress: 0,
        apiDown: false,
        result: null,
        previewIndex: 0,
        previewOpen: false,
        dirty: false,
        first: true,
        destroyed: false,
    };

    function setDirty(next) {
        const val = Boolean(next);
        if (ui.dirty === val) return;
        ui.dirty = val;
        opts.onDirtyChange?.(val);
    }

    /* ---------- разметка ---------- */

    const errorKeys = () => new Set(ui.errors.map(e => e.field));

    function fieldHtml({ key, label, value, placeholder = '', max = 96, area = false, hint = '', required = false, type = 'text', autocomplete = 'off' }) {
        const invalid = errorKeys().has(key);
        const control = area
            ? `<textarea class="tf-input tf-area" rows="3" maxlength="${max}" data-tf-field="${key}" data-tf-key="${key}" placeholder="${esc(placeholder)}"${invalid ? ' aria-invalid="true"' : ''}>${esc(value)}</textarea>`
            : `<input class="tf-input" type="${type}" maxlength="${max}" data-tf-field="${key}" data-tf-key="${key}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="${autocomplete}"${invalid ? ' aria-invalid="true"' : ''} />`;
        return `<label class="tf-field${invalid ? ' is-invalid' : ''}">
            <span class="tf-label">${label}${required ? ' <i class="tf-req" title="обязательно">*</i>' : ''}</span>
            ${control}
            ${hint ? `<span class="tf-hint" data-tf-hint="${key}">${hint}</span>` : ''}
        </label>`;
    }

    function urlHint() {
        const raw = String(draft.authorUrl || '').trim();
        if (!raw) return 'кнопка «✈ ТГК ↗» появится на карточке';
        const url = normalizeTgChannel(raw);
        return url ? `→ ${esc(url)} ✓` : '<span class="tf-bad">не похоже на ссылку: нужен @канал или t.me/канал</span>';
    }

    function contactHint() {
        const raw = String(draft.contact || '').trim();
        if (!raw) return 'не публикуется — только чтобы лисичка ответила';
        const nick = normalizeContact(raw);
        return nick ? `${esc(nick)} ✓ · не публикуется` : '<span class="tf-bad">5–32 символа: латиница, цифры и «_»</span>';
    }

    function aboutHtml() {
        const tgUser = opts.telegramUser;
        const tgName = tgUser ? cleanText(tgUser.username ? `@${tgUser.username}` : tgUser.first_name || '', 40) : '';
        return `<section class="tf-sec">
            <h3 class="tf-h"><span class="tf-n">1</span>О теме</h3>
            <div class="tf-grid2">
                ${fieldHtml({ key: 'title', label: 'Название темы', value: draft.title, placeholder: 'Например: Туманный рассвет', max: 96, required: true })}
                ${fieldHtml({ key: 'authorName', label: 'Имя автора — как подписать', value: draft.authorName, placeholder: 'Слопи', max: 64, required: true })}
            </div>
            <div class="tf-grid2">
                ${fieldHtml({ key: 'authorUrl', label: 'Ссылка на ТГК', value: draft.authorUrl, placeholder: '@канал или t.me/канал', max: 160, hint: urlHint() })}
                ${
                    source === 'miniapp'
                        ? `<div class="tf-field tf-tg-user"><span class="tf-label">Отправитель</span><span class="tf-tg-badge">${tgName ? `✈ ${esc(tgName)} · из Telegram ✓` : '✈ автор возьмётся из Telegram'}</span><span class="tf-hint">ник вводить не нужно</span></div>`
                        : fieldHtml({ key: 'contact', label: 'Твой Telegram для связи', value: draft.contact, placeholder: '@ник', max: 40, hint: contactHint(), required: true })
                }
            </div>
            ${fieldHtml({ key: 'description', label: 'Пара слов о теме', value: draft.description, placeholder: 'Настроение, детали, для каких чатов…', max: 380, area: true })}
        </section>`;
    }

    function catsHtml() {
        const designVal = draft.designStyle === 'minimal' || draft.minimalism ? 'minimal' : 'detailed';
        const platVal = ['desktop', 'mobile', 'both'].includes(draft.platform) ? draft.platform : 'both';
        return `<section class="tf-sec">
            <h3 class="tf-h"><span class="tf-n">2</span>Оформление, анимации и устройство</h3>
            <div class="tf-chips tf-flags" role="group" aria-label="Оформление и анимации">
                <button type="button" class="tf-chip tf-flag${draft.animated ? ' is-on' : ''}" data-tf-act="toggle-flag" data-flag="animated" aria-pressed="${draft.animated}">⚡ с анимациями</button>
                <button type="button" class="tf-chip tf-flag${!draft.animated ? ' is-on' : ''}" data-tf-act="set-anim-static" aria-pressed="${!draft.animated}">🧘 без анимаций</button>
                <button type="button" class="tf-chip tf-flag${designVal === 'minimal' ? ' is-on' : ''}" data-tf-act="set-design" data-design="minimal" aria-pressed="${designVal === 'minimal'}">✨ минималистичная</button>
                <button type="button" class="tf-chip tf-flag${designVal === 'detailed' ? ' is-on' : ''}" data-tf-act="set-design" data-design="detailed" aria-pressed="${designVal === 'detailed'}">🎨 детализированная</button>
            </div>
            <div class="tf-chips tf-flags" role="group" aria-label="Устройство" style="margin-top:8px;">
                <button type="button" class="tf-chip tf-flag${platVal === 'desktop' ? ' is-on' : ''}" data-tf-act="set-platform" data-platform="desktop" aria-pressed="${platVal === 'desktop'}">🖥 только ПК</button>
                <button type="button" class="tf-chip tf-flag${platVal === 'mobile' ? ' is-on' : ''}" data-tf-act="set-platform" data-platform="mobile" aria-pressed="${platVal === 'mobile'}">📱 только телефон</button>
                <button type="button" class="tf-chip tf-flag${platVal === 'both' ? ' is-on' : ''}" data-tf-act="set-platform" data-platform="both" aria-pressed="${platVal === 'both'}">🖥📱 ПК + телефон</button>
            </div>
        </section>`;
    }

    function colorsHtml() {
        const chips = colors
            .map(c => {
                const on = draft.colors.includes(c.id);
                const sw = c.swatch || normalizeHex(c.hex) || '#8a8f9e';
                return `<button type="button" class="tf-swatch${on ? ' is-on' : ''}" data-tf-act="toggle-color" data-id="${esc(c.id)}" aria-pressed="${on}"><span class="tf-dot" style="--c:${esc(sw)}"></span>${esc(c.label)}</button>`;
            })
            .join('');
        const custom = draft.customColors
            .map(
                (c, i) =>
                    `<span class="tf-swatch is-on is-custom"><span class="tf-dot" style="--c:${esc(normalizeHex(c.hex))}"></span>${esc(c.label)}<button type="button" class="tf-chip-x" data-tf-act="remove-color" data-idx="${i}" aria-label="Убрать цвет «${esc(c.label)}»">×</button></span>`
            )
            .join('');
        const hex = normalizeHex(ui.colorHex) || '#7fb7a4';
        const plus = ui.colorOpen
            ? `<span class="tf-color-panel">
                <input class="tf-input tf-inline-input" type="text" maxlength="32" data-tf-inline="color-label" data-tf-key="inline-color-label" value="${esc(ui.colorLabel)}" placeholder="название цвета" aria-label="Название цвета" />
                <input class="tf-color" type="color" data-tf-inline="color-pick" value="${esc(hex)}" aria-label="Выбрать цвет" />
                <input class="tf-input tf-hex" type="text" maxlength="7" data-tf-inline="color-hex" data-tf-key="inline-color-hex" value="${esc(ui.colorHex)}" aria-label="HEX цвета" spellcheck="false" />
                <button type="button" class="tf-mini tf-mini-ok" data-tf-act="add-color-confirm" aria-label="Добавить цвет">✓</button>
                <button type="button" class="tf-mini" data-tf-act="add-color-cancel" aria-label="Отмена">×</button>
               </span>`
            : `<button type="button" class="tf-swatch tf-chip-plus" data-tf-act="add-color-open" title="Добавить свой цвет" aria-label="Добавить свой цвет">＋</button>`;
        return `<section class="tf-sec">
            <h3 class="tf-h"><span class="tf-n">3</span>Цвета <small>для фильтра витрины · свой — через ＋</small></h3>
            <div class="tf-chips" role="group" aria-label="Цвета">${chips}${custom}${plus}</div>
            ${ui.inlineError.color ? `<p class="tf-inline-err" role="alert">${esc(ui.inlineError.color)}</p>` : ''}
        </section>`;
    }

    function thumbHtml(v, p, j) {
        const kinds = PREVIEW_KINDS.map(k => `<option value="${k.id}"${p.kind === k.id ? ' selected' : ''}>${k.label}</option>`).join('');
        return `<figure class="tf-thumb" data-pid="${esc(p.id)}">
            <span class="tf-thumb-img">${safeBlob(p.url) ? `<img src="${esc(safeBlob(p.url))}" alt="" />` : ''}<span class="tf-thumb-n">${j + 1}</span></span>
            <figcaption>
                <select class="tf-select" data-tf-pkind aria-label="Тип превью">${kinds}</select>
                <span class="tf-thumb-tools">
                    <button type="button" class="tf-mini" data-tf-act="preview-left" aria-label="Сдвинуть левее"${j === 0 ? ' disabled' : ''}>‹</button>
                    <button type="button" class="tf-mini" data-tf-act="preview-right" aria-label="Сдвинуть правее"${j === v.previews.length - 1 ? ' disabled' : ''}>›</button>
                    <button type="button" class="tf-mini tf-mini-del" data-tf-act="preview-remove" aria-label="Удалить превью">×</button>
                </span>
            </figcaption>
        </figure>`;
    }

    function variantHtml(v, i) {
        const keys = errorKeys();
        const count = draft.variants.length;
        const lim = limits();
        const hex = normalizeHex(v.colorHex) || '#8a8f9e';
        const t = v.theme;
        const themeStatus = !t
            ? '<span class="tf-file-status">файл ещё не выбран</span>'
            : t.error
              ? `<span class="tf-file-status is-err">✕ ${esc(t.error)}</span>`
              : `<span class="tf-file-status is-ok">✓ ${esc(t.name)} · ${esc(formatBytes(t.size))}${t.warnings.length ? ` · <b title="${esc(t.warnings.join(' '))}">CSS будет очищен</b>` : ''}</span>`;
        const notes = ui.varNotes[v.id] || [];
        const splash = v.splash;
        const splashUrl = safeBlob(splash?.url);
        const splashInner = splash
            ? `<div class="tf-splash">
                <span class="tf-splash-media">${
                    splash.type === 'video'
                        ? `<video src="${esc(splashUrl)}" muted loop playsinline autoplay preload="metadata"></video>`
                        : `<img src="${esc(splashUrl)}" alt="" />`
                }</span>
                <span class="tf-splash-info"><b>${splash.type === 'video' ? 'видео' : 'картинка'}</b> ${esc(cleanText(splash.name, 60))} · ${esc(formatBytes(splash.size))}</span>
                <button type="button" class="tf-mini tf-mini-del" data-tf-act="splash-remove" aria-label="Убрать заставку">×</button>
               </div>`
            : `<label class="tf-drop-add">
                <span class="tf-drop-plus">＋</span><span>картинка или видео заставки — перетащи или нажми</span>
                <input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" data-tf-file="splash" hidden />
               </label>`;
        const removing = ui.confirmRemove === v.id;
        return `<article class="tf-var${v.collapsed ? ' is-collapsed' : ''}" data-var-id="${esc(v.id)}" style="--vc:${esc(hex)}">
            <header class="tf-var-head">
                <button type="button" class="tf-var-toggle" data-tf-act="toggle-variant" aria-expanded="${!v.collapsed}" aria-label="${v.collapsed ? 'Развернуть' : 'Свернуть'} перекрас">${v.collapsed ? '▸' : '▾'}</button>
                <span class="tf-var-dot"></span>
                <b class="tf-var-title">Перекрас ${i + 1}</b>
                <span class="tf-var-sub" data-tf-var-sub>${esc(cleanText(v.label, 48))}</span>
                <span class="tf-var-stat">${v.previews.length} превью${t && !t.error ? ' · json ✓' : ''}${splash ? ' · заставка' : ''}</span>
                ${count > 1 ? `<button type="button" class="tf-mini tf-mini-del${removing ? ' is-confirm' : ''}" data-tf-act="remove-variant" aria-label="Удалить перекрас ${i + 1}">${removing ? 'точно удалить?' : '×'}</button>` : ''}
            </header>
            <div class="tf-var-body"${v.collapsed ? ' hidden' : ''}>
                <div class="tf-grid2">
                    <label class="tf-field${keys.has(`v:${v.id}:label`) ? ' is-invalid' : ''}">
                        <span class="tf-label">Название перекраса${count > 1 ? ' <i class="tf-req">*</i>' : ''}</span>
                        <input class="tf-input" type="text" maxlength="48" data-tf-vfield="label" data-tf-key="v:${esc(v.id)}:label" value="${esc(v.label)}" placeholder="${count > 1 ? 'Например: Красный' : 'Например: Основной (если будут другие цвета)'}" />
                    </label>
                    <div class="tf-field${keys.has(`v:${v.id}:hex`) ? ' is-invalid' : ''}">
                        <span class="tf-label">Цвет перекраса</span>
                        <span class="tf-color-row">
                            <input class="tf-color" type="color" data-tf-vfield="colorHex" value="${esc(hex)}" aria-label="Цвет перекраса ${i + 1}" />
                            <input class="tf-input tf-hex" type="text" maxlength="7" data-tf-vfield="colorHexText" data-tf-key="v:${esc(v.id)}:hex" value="${esc(v.colorHex)}" spellcheck="false" aria-label="HEX цвета перекраса" />
                        </span>
                    </div>
                </div>
                <div class="tf-block${keys.has(`v:${v.id}:theme`) ? ' is-invalid' : ''}">
                    <span class="tf-label">theme.json <i class="tf-req">*</i> <small>тема из SillyTavern, до ${esc(formatBytes(lim.maxThemeJsonBytes))}</small></span>
                    <div class="tf-file-row" data-tf-drop="theme">
                        <label class="tf-file-btn">📂 Выбрать theme.json<input type="file" accept=".json,application/json" data-tf-file="theme" hidden /></label>
                        ${source === 'extension' && opts.onGrabActiveTheme ? '<button type="button" class="tf-file-btn tf-grab" data-tf-act="grab-theme">✨ Взять мою активную тему из Таверны</button>' : ''}
                        ${themeStatus}
                    </div>
                </div>
                <div class="tf-block${keys.has(`v:${v.id}:previews`) ? ' is-invalid' : ''}">
                    <span class="tf-label">Превью <i class="tf-req">*</i> <small>до ${lim.maxPreviewsPerVariant} картинок · PNG/JPEG/WebP до ${esc(formatBytes(lim.maxPreviewBytes))} · у каждой выбери ПК / Телефон / Другое</small></span>
                    <div class="tf-drop" data-tf-drop="previews">
                        ${v.previews.length ? `<div class="tf-thumbs">${v.previews.map((p, j) => thumbHtml(v, p, j)).join('')}</div>` : ''}
                        ${
                            v.previews.length < lim.maxPreviewsPerVariant
                                ? `<label class="tf-drop-add">
                                    <span class="tf-drop-plus">＋</span><span>${v.previews.length ? 'ещё картинки' : 'перетащи сюда скриншоты или нажми'}</span>
                                    <input type="file" multiple accept="image/png,image/jpeg,image/webp" data-tf-file="previews" hidden />
                                   </label>`
                                : ''
                        }
                    </div>
                </div>
                <div class="tf-block${keys.has(`v:${v.id}:splash`) ? ' is-invalid' : ''}">
                    <span class="tf-label">Превью заставки <small>необязательно · картинка до ${esc(formatBytes(lim.maxSplashImageBytes))} или видео mp4/webm до ${esc(formatBytes(lim.maxSplashVideoBytes))}</small></span>
                    <div class="tf-drop tf-drop-splash" data-tf-drop="splash">${splashInner}</div>
                </div>
                ${notes.length ? `<ul class="tf-notes" role="alert">${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
            </div>
        </article>`;
    }

    function variantsHtml() {
        const lim = limits();
        const canAdd = draft.variants.length < lim.maxVariants;
        return `<section class="tf-sec">
            <h3 class="tf-h"><span class="tf-n">4</span>Перекрасы <small>одна тема в разных цветах — у каждого свой theme.json и превью</small></h3>
            <div class="tf-vars">${draft.variants.map((v, i) => variantHtml(v, i)).join('')}</div>
            <button type="button" class="tf-btn tf-btn-ghost tf-add-var" data-tf-act="add-variant"${canAdd ? '' : ' disabled'}>＋ Добавить перекрас${canAdd ? '' : ` (максимум ${lim.maxVariants})`}</button>
        </section>`;
    }

    function barHtml() {
        const bot = config.botUrl || SUBMIT_CONFIG.botUrl;
        const errors = ui.errors.length
            ? `<div class="tf-errors" role="alert"><b>Почти готово, поправь:</b><ul>${ui.errors.map(e => `<li>${esc(e.message)}</li>`).join('')}</ul></div>`
            : '';
        const progress = ui.sending
            ? `<div class="tf-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ui.progress * 100)}">
                <span class="tf-progress-fill" style="width:${Math.round(ui.progress * 100)}%"></span>
                <span class="tf-progress-text">${ui.progress >= 0.999 ? 'файлы загружены, лисичка проверяет…' : `загружаю… ${Math.round(ui.progress * 100)}%`}</span>
               </div>`
            : '';
        const fallback = ui.apiDown
            ? `<div class="tf-fallback" role="status">
                <b>Сервер приёма заявок сейчас не отвечает 😿</b>
                <p>Ничего не потеряно: скачай пакет и отправь файл боту <a href="${esc(bot)}" target="_blank" rel="noopener noreferrer">@SloppyHelper_bot</a> — он примет его вручную.</p>
                <span class="tf-actions">
                    <button type="button" class="tf-btn tf-btn-primary" data-tf-act="download-pack">⬇ Скачать пакет (theme-pack.json)</button>
                    <a class="tf-btn tf-btn-ghost" href="${esc(bot)}" target="_blank" rel="noopener noreferrer">✈ Открыть бота ↗</a>
                </span>
               </div>`
            : '';
        const disabledReason = cleanText(opts.submitDisabledReason || '', 120);
        const submitBtn = hideSubmitButton
            ? ''
            : `<button type="button" class="tf-btn tf-btn-primary tf-btn-lg" data-tf-act="submit"${ui.sending || disabledReason ? ' disabled' : ''}>${ui.sending ? 'Отправляю…' : disabledReason ? esc(disabledReason) : 'Отправить'}</button>`;
        return `${errors}${progress}${fallback}
            <div class="tf-actions">
                ${submitBtn}
                ${ui.apiDown ? '' : '<button type="button" class="tf-link" data-tf-act="download-pack">или скачать пакет для бота</button>'}
            </div>
            <p class="tf-note">заявку посмотрит Слопи и ответит в Telegram · бот: <a href="${esc(bot)}" target="_blank" rel="noopener noreferrer">@SloppyHelper_bot</a></p>`;
    }

    function formHtml() {
        return `<div class="tf tf-src-${source}" data-tf-root>
            ${opts.notice ? `<div class="tf-notice" role="note">${esc(opts.notice)}</div>` : ''}
            <div class="tf-layout">
                <div class="tf-main">
                    ${aboutHtml()}
                    ${catsHtml()}
                    ${colorsHtml()}
                    ${variantsHtml()}
                    <div class="tf-hp" aria-hidden="true"><label>Сайт <input type="text" name="website" tabindex="-1" autocomplete="off" data-tf-field="website" value="${esc(draft.website)}" /></label></div>
                    <div class="tf-bar" data-tf-part="bar">${barHtml()}</div>
                </div>
                ${renderSubmitPreviewSectionHtml(draft, { categories, colors, activeIndex: ui.previewIndex, compactMobilePreview, previewOpen: ui.previewOpen })}
            </div>
        </div>`;
    }

    function successHtml() {
        const ticket = cleanText(ui.result?.ticketId || '', 32);
        return `<div class="tf tf-src-${source}" data-tf-root>
            <div class="tf-done" role="status">
                <span class="tf-done-fox" aria-hidden="true">🦊</span>
                <h3 class="tf-done-title">Заявка отправлена 🦊</h3>
                ${ticket ? `<p class="tf-done-ticket">номер тикета: <b>${esc(ticket)}</b></p>` : ''}
                <p class="tf-done-text">Лисичка отнесла тему Слопи на модерацию. Ответ придёт в Telegram — обычно в течение пары дней.</p>
                ${source === 'miniapp' ? '' : '<button type="button" class="tf-btn tf-btn-ghost" data-tf-act="again">Предложить ещё одну тему</button>'}
            </div>
        </div>`;
    }

    function previewHtml() {
        return renderSubmitPreviewHtml(draft, { categories, colors, activeIndex: ui.previewIndex });
    }

    /* ---------- отрисовка ---------- */

    function captureFocus() {
        const a = host.ownerDocument?.activeElement;
        if (!a || !host.contains(a)) return null;
        const key = a.getAttribute('data-tf-key');
        if (!key) return null;
        let start = null;
        let end = null;
        try {
            start = a.selectionStart;
            end = a.selectionEnd;
        } catch {
            /* не текстовое поле */
        }
        return { key, start, end };
    }

    function restoreFocus(f) {
        if (!f) return;
        const el = Array.from(host.querySelectorAll('[data-tf-key]')).find(x => x.getAttribute('data-tf-key') === f.key);
        if (!el) return;
        el.focus({ preventScroll: true });
        try {
            if (f.start !== null) el.setSelectionRange(f.start, f.end);
        } catch {
            /* ок */
        }
    }

    function emitState() {
        opts.onState?.({ sending: ui.sending, progress: ui.progress, done: Boolean(ui.result), ticketId: ui.result?.ticketId || '', dirty: ui.dirty });
    }

    function render() {
        if (ui.destroyed) return;
        const fold = host.querySelector?.('details.tf-pv-fold');
        if (fold) ui.previewOpen = Boolean(fold.open);
        const focus = captureFocus();
        host.innerHTML = ui.result ? successHtml() : formHtml();
        restoreFocus(focus);
        opts.decorate?.(host, { first: ui.first });
        ui.first = false;
        emitState();
    }

    function renderPreview() {
        const box = host.querySelector('[data-tf-part="preview"]');
        if (box) box.innerHTML = previewHtml();
    }

    function renderBar() {
        const bar = host.querySelector('[data-tf-part="bar"]');
        if (bar) bar.innerHTML = barHtml();
        emitState();
    }

    function focusKey(key) {
        restoreFocus({ key, start: null, end: null });
    }

    function revalidateIfShown() {
        if (!ui.errors.length) return;
        ui.errors = validateDraft(draft, { source, limits: limits() }).errors;
    }

    /* ---------- файлы ---------- */

    function variantById(id) {
        return draft.variants.find(v => v.id === id) || null;
    }

    function wouldExceedTotal(extra) {
        return totalUploadBytes(draft) + extra > limits().maxTotalBytes;
    }

    function makeUrl(file) {
        try {
            return URL.createObjectURL(file);
        } catch {
            return '';
        }
    }

    function measurePreview(p) {
        if (!p.url || typeof Image !== 'function') return;
        const img = new Image();
        img.addEventListener('load', () => {
            if (p.kindTouched || !img.naturalWidth) return;
            p.kind = img.naturalWidth >= img.naturalHeight ? 'desktop' : 'mobile';
            const sel = host.querySelector(`[data-pid="${CSS.escape(p.id)}"] select`);
            if (sel) sel.value = p.kind;
            renderPreview();
        });
        img.src = p.url;
    }

    function addPreviewFiles(v, fileList) {
        const lim = limits();
        const notes = [];
        let added = 0;
        for (const f of Array.from(fileList || [])) {
            if (v.previews.length >= lim.maxPreviewsPerVariant) {
                notes.push(`В перекрасе максимум ${lim.maxPreviewsPerVariant} превью — лишние не добавлены.`);
                break;
            }
            const err = checkPreviewFile(f, lim);
            if (err) {
                notes.push(err);
                continue;
            }
            if (wouldExceedTotal(f.size)) {
                notes.push(`Все файлы вместе — не больше ${formatBytes(lim.maxTotalBytes)}; «${cleanText(f.name, 40)}» не влез.`);
                continue;
            }
            const p = { id: uid('p'), file: f, name: cleanText(f.name || 'preview', 80), size: f.size, kind: v.previews.some(x => x.kind === 'desktop') ? 'mobile' : 'desktop', kindTouched: false, url: makeUrl(f) };
            v.previews.push(p);
            added++;
            measurePreview(p);
        }
        if (added > 0) setDirty(true);
        ui.varNotes[v.id] = notes;
        revalidateIfShown();
        render();
    }

    function setSplash(v, file) {
        const lim = limits();
        const { type, error } = checkSplashFile(file, lim);
        if (error) {
            ui.varNotes[v.id] = [error];
            render();
            return;
        }
        if (wouldExceedTotal(file.size - (Number(v.splash?.size) || 0))) {
            ui.varNotes[v.id] = [`Все файлы вместе — не больше ${formatBytes(lim.maxTotalBytes)}.`];
            render();
            return;
        }
        if (v.splash?.url) URL.revokeObjectURL(v.splash.url);
        v.splash = { file, name: cleanText(file.name || 'splash', 80), size: file.size, type, url: makeUrl(file) };
        setDirty(true);
        ui.varNotes[v.id] = [];
        revalidateIfShown();
        render();
    }

    async function setThemeFile(v, file) {
        if (!file) return;
        v.theme = await readThemeFile(file, limits());
        if (!v.theme.error && !cleanText(draft.title, 96) && v.theme.stName) draft.title = cleanText(v.theme.stName, 96);
        setDirty(true);
        ui.varNotes[v.id] = [];
        revalidateIfShown();
        render();
    }

    /* ---------- отправка ---------- */

    async function submit() {
        if (ui.sending || ui.result || ui.destroyed) return;
        if (opts.submitDisabledReason) {
            notify(opts.submitDisabledReason, 'error');
            return;
        }
        const res = validateDraft(draft, { source, limits: limits() });
        if (source === 'miniapp' && !opts.initData) res.errors.push({ field: 'initData', message: 'Отправка из мини-приложения работает только внутри Telegram.' });
        ui.errors = res.errors;
        if (ui.errors.length) {
            render();
            host.querySelector('.tf-errors')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        let fd;
        try {
            fd = buildSubmitFormData(draft, { source, initData: opts.initData || '' });
        } catch (err) {
            ui.errors = [{ field: '', message: `Не удалось собрать заявку: ${err?.message || err}` }];
            renderBar();
            return;
        }
        ui.sending = true;
        ui.progress = 0;
        renderBar();
        const resp = await sendSubmission(config.submitUrl || SUBMIT_CONFIG.submitUrl, fd, {
            onProgress: frac => {
                ui.progress = Math.max(0, Math.min(1, frac));
                const fill = host.querySelector('.tf-progress-fill');
                const text = host.querySelector('.tf-progress-text');
                const bar = host.querySelector('.tf-progress');
                const pct = Math.round(ui.progress * 100);
                if (fill) fill.style.width = `${pct}%`;
                if (bar) bar.setAttribute('aria-valuenow', String(pct));
                if (text) text.textContent = ui.progress >= 0.999 ? 'файлы загружены, лисичка проверяет…' : `загружаю… ${pct}%`;
                emitState();
            },
        });
        ui.sending = false;
        if (ui.destroyed) return;
        if (resp.ok) {
            ui.result = { ticketId: cleanText(resp.data?.ticketId || '', 32) };
            ui.errors = [];
            ui.apiDown = false;
            setDirty(false);
            render();
            notify(`Заявка отправлена${ui.result.ticketId ? ` · ${ui.result.ticketId}` : ''} 🦊`, 'success');
            return;
        }
        if (resp.status === 0 || resp.status >= 500 || !resp.data) {
            ui.apiDown = true;
            ui.errors = [{ field: '', message: resp.timeout ? 'Сервер слишком долго не отвечал.' : 'Не получилось связаться с сервером приёма заявок.' }];
        } else if (resp.status === 429) {
            ui.errors = [{ field: '', message: cleanText(resp.data?.error, 300) || 'Слишком много заявок подряд — подожди пару минут и попробуй снова.' }];
        } else {
            ui.errors = [{ field: mapServerField(resp.data?.field), message: cleanText(resp.data?.error, 300) || `Сервер отклонил заявку (код ${resp.status}).` }];
        }
        render();
        host.querySelector('.tf-errors')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function mapServerField(field) {
        const m = /^v(\d+)_(theme|preview|splash)/.exec(String(field || ''));
        if (m) {
            const v = draft.variants[Number(m[1])];
            if (v) return `v:${v.id}:${m[2] === 'preview' ? 'previews' : m[2]}`;
        }
        return String(field || '');
    }

    async function downloadPack() {
        try {
            const pack = await buildThemePackV2(draft, { source });
            const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = host.ownerDocument.createElement('a');
            a.href = url;
            a.download = `${pack.slug}-theme-pack.json`;
            host.ownerDocument.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            notify(`Готово: ${pack.slug}-theme-pack.json — отправь его боту @SloppyHelper_bot ✦`, 'success');
        } catch (err) {
            notify(`Не получилось собрать пакет: ${err?.message || err}`, 'error');
        }
    }

    /* ---------- события ---------- */

    function commitCategory() {
        const r = addCustomCategory(draft, ui.catText, categories);
        if (!r.ok) {
            ui.inlineError.cat = r.error || '';
            render();
            focusKey('inline-cat');
            return;
        }
        ui.catText = '';
        ui.catOpen = false;
        ui.inlineError.cat = '';
        setDirty(true);
        revalidateIfShown();
        render();
        host.querySelector('[data-tf-act="add-cat-open"]')?.focus({ preventScroll: true });
    }

    function commitColor() {
        const r = addCustomColor(draft, { label: ui.colorLabel, hex: ui.colorHex }, colors);
        if (!r.ok) {
            ui.inlineError.color = r.error || '';
            render();
            focusKey('inline-color-label');
            return;
        }
        ui.colorLabel = '';
        ui.colorOpen = false;
        ui.inlineError.color = '';
        setDirty(true);
        render();
        host.querySelector('[data-tf-act="add-color-open"]')?.focus({ preventScroll: true });
    }

    async function onClick(e) {
        const target = e.target;
        if (!(target instanceof Element)) return;
        const el = target.closest('[data-tf-act]');
        if (!el || !host.contains(el) || el.hasAttribute('disabled')) return;
        const act = el.getAttribute('data-tf-act');
        const varEl = el.closest('[data-var-id]');
        const v = varEl ? variantById(varEl.getAttribute('data-var-id')) : null;
        const pid = el.closest('[data-pid]')?.getAttribute('data-pid') || '';
        if (act !== 'remove-variant' && ui.confirmRemove) ui.confirmRemove = '';
        switch (act) {
            case 'toggle-style': {
                const id = el.getAttribute('data-id') || '';
                const i = draft.styles.indexOf(id);
                if (i >= 0) draft.styles.splice(i, 1);
                else if (id) draft.styles.push(id);
                setDirty(true);
                revalidateIfShown();
                render();
                break;
            }
            case 'add-cat-open':
                ui.catOpen = true;
                ui.inlineError.cat = '';
                render();
                focusKey('inline-cat');
                break;
            case 'add-cat-confirm':
                commitCategory();
                break;
            case 'add-cat-cancel':
                ui.catOpen = false;
                ui.catText = '';
                ui.inlineError.cat = '';
                render();
                break;
            case 'remove-cat':
                removeCustomCategory(draft, Number(el.getAttribute('data-idx')));
                setDirty(true);
                render();
                break;
            case 'toggle-flag': {
                const flag = el.getAttribute('data-flag');
                if (flag === 'animated' || flag === 'minimalism') {
                    draft[flag] = !draft[flag];
                    if (flag === 'minimalism') draft.designStyle = draft.minimalism ? 'minimal' : 'detailed';
                    setDirty(true);
                }
                render();
                break;
            }
            case 'set-anim-static':
                draft.animated = false;
                setDirty(true);
                render();
                break;
            case 'set-design': {
                const d = el.getAttribute('data-design') === 'minimal' ? 'minimal' : 'detailed';
                draft.designStyle = d;
                draft.minimalism = d === 'minimal';
                setDirty(true);
                render();
                break;
            }
            case 'set-platform': {
                const p = el.getAttribute('data-platform') || 'both';
                draft.platform = ['desktop', 'mobile', 'both'].includes(p) ? p : 'both';
                setDirty(true);
                render();
                break;
            }
            case 'toggle-color': {
                const id = el.getAttribute('data-id') || '';
                const i = draft.colors.indexOf(id);
                if (i >= 0) draft.colors.splice(i, 1);
                else if (id) draft.colors.push(id);
                setDirty(true);
                render();
                break;
            }
            case 'add-color-open':
                ui.colorOpen = true;
                ui.inlineError.color = '';
                render();
                focusKey('inline-color-label');
                break;
            case 'add-color-confirm':
                commitColor();
                break;
            case 'add-color-cancel':
                ui.colorOpen = false;
                ui.inlineError.color = '';
                render();
                break;
            case 'remove-color':
                removeCustomColor(draft, Number(el.getAttribute('data-idx')));
                setDirty(true);
                render();
                break;
            case 'add-variant': {
                const nv = addVariant(draft, limits());
                if (!nv) break;
                draft.variants.forEach(x => {
                    if (x !== nv && x.theme && x.previews.length) x.collapsed = true;
                });
                setDirty(true);
                render();
                host.querySelector(`[data-var-id="${CSS.escape(nv.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                break;
            }
            case 'remove-variant':
                if (!v) break;
                if (ui.confirmRemove !== v.id && (v.theme || v.previews.length || v.splash)) {
                    ui.confirmRemove = v.id;
                    render();
                    break;
                }
                ui.confirmRemove = '';
                if (removeVariant(draft, v.id)) setDirty(true);
                ui.previewIndex = 0;
                revalidateIfShown();
                render();
                break;
            case 'toggle-variant':
                if (v) v.collapsed = !v.collapsed;
                render();
                break;
            case 'grab-theme':
                if (!v || !opts.onGrabActiveTheme) break;
                try {
                    const { theme, warnings } = await opts.onGrabActiveTheme();
                    v.theme = themeEntryFromObject(theme, warnings || []);
                    if (!cleanText(draft.title, 96) && theme?.name) draft.title = cleanText(theme.name, 96);
                    setDirty(true);
                    revalidateIfShown();
                    render();
                    notify(`Взята активная тема «${cleanText(theme?.name || '', 60)}»`, 'success');
                } catch (err) {
                    notify(`Не удалось считать тему из Таверны: ${err?.message || err}`, 'error');
                }
                break;
            case 'preview-left':
            case 'preview-right':
            case 'preview-remove': {
                if (!v) break;
                const j = v.previews.findIndex(p => p.id === pid);
                if (j < 0) break;
                if (act === 'preview-remove') {
                    const [gone] = v.previews.splice(j, 1);
                    if (gone?.url) URL.revokeObjectURL(gone.url);
                } else moveItem(v.previews, j, act === 'preview-left' ? -1 : 1);
                setDirty(true);
                revalidateIfShown();
                render();
                break;
            }
            case 'splash-remove':
                if (!v?.splash) break;
                if (v.splash.url) URL.revokeObjectURL(v.splash.url);
                v.splash = null;
                setDirty(true);
                render();
                break;
            case 'preview-variant':
                ui.previewIndex = Number(el.getAttribute('data-idx')) || 0;
                renderPreview();
                break;
            case 'submit':
                await submit();
                break;
            case 'download-pack':
                await downloadPack();
                break;
            case 'again':
                for (const x of draft.variants) revokeVariantUrls(x);
                Object.assign(draft, createSubmitDraft());
                ui.result = null;
                ui.errors = [];
                ui.previewIndex = 0;
                ui.previewOpen = false;
                setDirty(false);
                render();
                host.scrollIntoView({ behavior: 'smooth', block: 'start' });
                break;
        }
    }

    function onInput(e) {
        const t = e.target;
        if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
        const field = t.getAttribute('data-tf-field');
        if (field && field in draft && typeof draft[field] === 'string') {
            draft[field] = t.value;
            if (field !== 'website') setDirty(true);
            if (field === 'authorUrl' || field === 'contact') {
                const hint = host.querySelector(`[data-tf-hint="${field}"]`);
                if (hint) hint.innerHTML = field === 'authorUrl' ? urlHint() : contactHint();
            }
            if (field !== 'website' && field !== 'contact') renderPreview();
            return;
        }
        const inline = t.getAttribute('data-tf-inline');
        if (inline === 'cat') ui.catText = t.value;
        else if (inline === 'color-label') ui.colorLabel = t.value;
        else if (inline === 'color-pick') {
            ui.colorHex = t.value;
            const hexEl = host.querySelector('[data-tf-inline="color-hex"]');
            if (hexEl) hexEl.value = t.value;
        } else if (inline === 'color-hex') {
            ui.colorHex = t.value;
            const h = normalizeHex(t.value);
            const pick = host.querySelector('[data-tf-inline="color-pick"]');
            if (h && pick) pick.value = h;
        }
        if (inline) return;
        const vfield = t.getAttribute('data-tf-vfield');
        const varEl = t.closest('[data-var-id]');
        const v = varEl ? variantById(varEl.getAttribute('data-var-id')) : null;
        if (!vfield || !v || !varEl) return;
        if (vfield === 'label') {
            v.label = t.value;
            const sub = varEl.querySelector('[data-tf-var-sub]');
            if (sub) sub.textContent = cleanText(t.value, 48);
        } else if (vfield === 'colorHex' || vfield === 'colorHexText') {
            const h = normalizeHex(t.value);
            if (vfield === 'colorHexText') v.colorHex = t.value;
            else v.colorHex = h || v.colorHex;
            if (h) {
                if (vfield === 'colorHex') v.colorHex = h;
                varEl.style.setProperty('--vc', h);
                const other = varEl.querySelector(vfield === 'colorHex' ? '[data-tf-vfield="colorHexText"]' : '[data-tf-vfield="colorHex"]');
                if (other) other.value = h;
            }
        }
        setDirty(true);
        renderPreview();
    }

    async function onChange(e) {
        const t = e.target;
        if (t instanceof HTMLSelectElement && t.hasAttribute('data-tf-pkind')) {
            const v = variantById(t.closest('[data-var-id]')?.getAttribute('data-var-id') || '');
            const p = v?.previews.find(x => x.id === t.closest('[data-pid]')?.getAttribute('data-pid'));
            if (p && KIND_IDS.includes(t.value)) {
                p.kind = t.value;
                p.kindTouched = true;
                setDirty(true);
                renderPreview();
            }
            return;
        }
        if (!(t instanceof HTMLInputElement) || t.type !== 'file') return;
        const kind = t.getAttribute('data-tf-file');
        const v = variantById(t.closest('[data-var-id]')?.getAttribute('data-var-id') || '');
        if (!v || !t.files?.length) return;
        const files = Array.from(t.files);
        t.value = '';
        if (kind === 'previews') addPreviewFiles(v, files);
        else if (kind === 'splash') setSplash(v, files[0]);
        else if (kind === 'theme') await setThemeFile(v, files[0]);
    }

    function onKeydown(e) {
        const t = e.target;
        if (!(t instanceof HTMLInputElement)) return;
        const inline = t.getAttribute('data-tf-inline');
        if (!inline) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            if (inline === 'cat') commitCategory();
            else commitColor();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (inline === 'cat') {
                ui.catOpen = false;
                ui.catText = '';
            } else ui.colorOpen = false;
            render();
        }
    }

    function dropZoneOf(e) {
        const t = e.target;
        return t instanceof Element ? t.closest('[data-tf-drop]') : null;
    }

    function onDragOver(e) {
        const zone = dropZoneOf(e);
        if (!zone || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        zone.classList.add('is-over');
    }

    function onDragLeave(e) {
        const zone = dropZoneOf(e);
        if (zone && !(e.relatedTarget instanceof Node && zone.contains(e.relatedTarget))) zone.classList.remove('is-over');
    }

    async function onDrop(e) {
        const zone = dropZoneOf(e);
        if (!zone || !e.dataTransfer?.files?.length) return;
        e.preventDefault();
        zone.classList.remove('is-over');
        const v = variantById(zone.closest('[data-var-id]')?.getAttribute('data-var-id') || '');
        if (!v) return;
        const files = Array.from(e.dataTransfer.files);
        const kind = zone.getAttribute('data-tf-drop');
        if (kind === 'previews') addPreviewFiles(v, files);
        else if (kind === 'splash') setSplash(v, files[0]);
        else if (kind === 'theme') await setThemeFile(v, files[0]);
    }

    function onToggle(e) {
        const t = e.target;
        if (t && typeof t.matches === 'function' && t.matches('details.tf-pv-fold')) {
            ui.previewOpen = Boolean(t.open);
        }
    }

    const listeners = [
        ['click', onClick, false],
        ['input', onInput, false],
        ['change', onChange, false],
        ['keydown', onKeydown, false],
        ['dragover', onDragOver, false],
        ['dragleave', onDragLeave, false],
        ['drop', onDrop, false],
        ['toggle', onToggle, true],
    ];
    for (const [type, fn, capture] of listeners) host.addEventListener(type, fn, capture);
    render();

    return {
        draft,
        submit,
        render,
        downloadPack,
        get state() {
            return { sending: ui.sending, progress: ui.progress, done: Boolean(ui.result), ticketId: ui.result?.ticketId || '', dirty: ui.dirty };
        },
        setHideSubmitButton(next) {
            const val = Boolean(next);
            if (hideSubmitButton === val) return;
            hideSubmitButton = val;
            if (!ui.result) renderBar();
        },
        setCategories(list) {
            categories = mergeById(DEFAULT_CATEGORIES, list);
            render();
        },
        setColors(list) {
            colors = mergeById(BASE_COLORS, list);
            render();
        },
        setConfig(next) {
            config = { ...config, ...(next || {}) };
            if (Array.isArray(next?.categories) && next.categories.length) categories = mergeById(categories, next.categories);
            if (Array.isArray(next?.colors) && next.colors.length) colors = mergeById(colors, next.colors);
            if (!ui.sending) render();
        },
        destroy() {
            ui.destroyed = true;
            for (const [type, fn, capture] of listeners) host.removeEventListener(type, fn, capture);
        },
    };
}
