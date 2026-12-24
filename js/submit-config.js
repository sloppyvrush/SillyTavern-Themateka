// Тематека · единый конфиг формы «Предложить тему» (сайт, Telegram Mini App, расширение).
// Здесь — только публичные адреса. Актуальные значения подтягиваются с API: GET /api/config.

export const SUBMIT_API_BASE = 'https://thematekasloppy.duckdns.org';

export const SUBMIT_CONFIG = Object.freeze({
    configUrl: `${SUBMIT_API_BASE}/api/config`,
    submitUrl: `${SUBMIT_API_BASE}/api/submit`,
    miniAppUrl: 'https://sloppyvrush.github.io/SillyTavern-Themateka/miniapp/',
    siteSubmitUrl: 'https://sloppyvrush.github.io/SillyTavern-Themateka/#submit',
    botUrl: 'https://t.me/SloppyHelper_bot',
    channelUrl: 'https://t.me/sillysloppy',
    limits: Object.freeze({
        maxVariants: 6,
        maxPreviewsPerVariant: 8,
        maxPreviewBytes: 5 * 1024 * 1024,
        maxSplashImageBytes: 5 * 1024 * 1024,
        maxSplashVideoBytes: 20 * 1024 * 1024,
        maxThemeJsonBytes: 3 * 1024 * 1024,
        maxTotalBytes: 60 * 1024 * 1024,
    }),
    categories: [],
    colors: [],
});

const LIMIT_KEYS = Object.keys(SUBMIT_CONFIG.limits);

/** Пропускает только https:// адреса без логина/пароля. */
function safeHttpsUrl(value, fallback) {
    if (typeof value !== 'string') return fallback;
    try {
        const u = new URL(value.trim());
        if (u.protocol !== 'https:' || u.username || u.password) return fallback;
        return u.href;
    } catch {
        return fallback;
    }
}

/**
 * Склеивает базовый конфиг с ответом /api/config (всё непроверенное отбрасывается).
 * @param {any} remote
 */
export function mergeSubmitConfig(remote) {
    const base = SUBMIT_CONFIG;
    const r = remote && typeof remote === 'object' ? remote : {};
    const limits = { ...base.limits };
    if (r.limits && typeof r.limits === 'object') {
        for (const key of LIMIT_KEYS) {
            const n = Number(r.limits[key]);
            if (Number.isFinite(n) && n > 0) limits[key] = Math.floor(n);
        }
    }
    const categories = Array.isArray(r.categories)
        ? r.categories
              .filter(c => c && typeof c.id === 'string' && typeof c.label === 'string')
              .map(c => ({ id: c.id.trim().toLowerCase().slice(0, 40), label: c.label.trim().slice(0, 48) }))
              .filter(c => /^[a-z0-9][a-z0-9-_]{1,39}$/.test(c.id) && c.label)
        : [];
    const colors = Array.isArray(r.colors)
        ? r.colors
              .filter(c => c && typeof c.id === 'string' && typeof c.label === 'string')
              .map(c => ({
                  id: c.id.trim().toLowerCase().slice(0, 40),
                  label: c.label.trim().slice(0, 32),
                  hex: typeof c.hex === 'string' && /^#[0-9a-f]{6}$/i.test(c.hex.trim()) ? c.hex.trim() : '',
              }))
              .filter(c => /^[a-z0-9][a-z0-9-_]{1,39}$/.test(c.id) && c.label)
        : [];
    return {
        configUrl: base.configUrl,
        submitUrl: safeHttpsUrl(r.submitUrl, base.submitUrl),
        miniAppUrl: safeHttpsUrl(r.miniAppUrl, base.miniAppUrl),
        siteSubmitUrl: safeHttpsUrl(r.siteSubmitUrl, base.siteSubmitUrl),
        botUrl: safeHttpsUrl(r.botUrl, base.botUrl),
        channelUrl: safeHttpsUrl(r.channelUrl, base.channelUrl),
        limits,
        categories,
        colors,
    };
}

let cached = null;

/**
 * Загружает /api/config один раз за сессию (таймаут 6 с). При недоступном API — базовый конфиг.
 * @returns {Promise<ReturnType<typeof mergeSubmitConfig> & { online: boolean }>}
 */
export function loadSubmitConfig() {
    if (cached) return cached;
    cached = (async () => {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : 0;
        try {
            const resp = await fetch(SUBMIT_CONFIG.configUrl, { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache', signal: ctrl?.signal });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const json = await resp.json();
            return { ...mergeSubmitConfig(json), online: true };
        } catch {
            cached = null; // в следующий раз попробуем снова
            return { ...mergeSubmitConfig(null), online: false };
        } finally {
            if (timer) clearTimeout(timer);
        }
    })();
    return cached;
}
