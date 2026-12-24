// Модуль строгой безопасности SillyTavern-ThemeGallery (0 eval, защита от XSS и CSS-инъекций, белые списки схем).

const HTML_ESCAPE_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGBA_COLOR_RE = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,62}$/;
const CATEGORY_ID_RE = /^[a-z0-9][a-z0-9-_]{1,39}$/;
const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export const DEFAULT_CATEGORIES = [
    { id: 'minimalism', label: 'Минимализм' },
    { id: 'art', label: 'Арт / Иллюстративные' },
    { id: 'custom-layout', label: 'Кастом-лейаут' },
    { id: 'doomer', label: 'Думер / Пост-панк' },
    { id: 'fantasy', label: 'Фэнтези / Романтэнси' },
    { id: 'gothic', label: 'Готика / Дарк' },
    { id: 'scifi', label: 'Киберпанк / Sci-Fi' },
    { id: 'retro', label: 'Ретро / Винтаж / Y2K' },
    { id: 'cozy', label: 'Уютные / Пастель' },
    { id: 'anime', label: 'Аниме / Новелла' },
    { id: 'fandom', label: 'Игры / Фандомы' },
    { id: 'holiday', label: 'Праздничные' },
];

export const ALLOWED_STYLES = new Set(DEFAULT_CATEGORIES.map(c => c.id));

export const ALLOWED_COLORS = new Set([
    'red',
    'amber',
    'blue',
    'purple',
    'green',
    'dark',
    'light',
    'multicolor',
]);

/**
 * Экранирует все 5 опасных HTML-символов: & < > " '
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, ch => HTML_ESCAPE_MAP[ch]);
}

/**
 * Проверяет строгий HEX-цвет для безопасной вставки в CSS-переменные и свотчи.
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function sanitizeHexColor(value, fallback = '#8a8f9e') {
    const s = typeof value === 'string' ? value.trim() : '';
    return HEX_COLOR_RE.test(s) ? s : fallback;
}

/**
 * Проверяет цвет темы ST (HEX или rgb/rgba).
 * @param {unknown} value
 * @param {string} fallback
 * @returns {string}
 */
export function sanitizeStColor(value, fallback = 'rgba(24, 24, 28, 0.9)') {
    const s = typeof value === 'string' ? value.trim() : '';
    if (HEX_COLOR_RE.test(s) || RGBA_COLOR_RE.test(s)) return s;
    return fallback;
}

/**
 * Нормализует slug темы (только латиница в нижнем регистре, цифры, дефис и подчёркивание).
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
export function sanitizeSlug(value, fallback = 'custom-theme') {
    const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (SLUG_RE.test(raw)) return raw;
    const cleaned = raw
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 62);
    return SLUG_RE.test(cleaned) ? cleaned : fallback;
}

/**
 * Проверяет строгий безопасный идентификатор категории стиля (2..40 символов: a-z, 0-9, -, _).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidCategoryId(value) {
    if (typeof value !== 'string') return false;
    return CATEGORY_ID_RE.test(value.trim().toLowerCase());
}

/**
 * Формирует аккуратную подпись для динамической категории из её slug, если label не задан явно.
 * @param {string} categoryId
 * @returns {string}
 */
export function formatCategoryFallbackLabel(categoryId) {
    const clean = String(categoryId || '').trim().replace(/[-_]+/g, ' ');
    if (!clean) return 'Категория';
    return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Нормализует ссылку на канал/профиль креатора строго в валидный https:// URL:
 * - "@channel" -> "https://t.me/channel"
 * - "t.me/channel" / "telegram.me/channel" -> "https://t.me/channel"
 * - "https://..." -> проверенный внешний https:// URL
 * Любые javascript:, http:, data:, относительные пути и невалидные строки отбрасываются в "".
 *
 * @param {unknown} rawInput
 * @returns {string}
 */
export function normalizeCreatorUrl(rawInput) {
    if (typeof rawInput !== 'string') return '';
    const trimmed = rawInput.trim();
    if (!trimmed) return '';
    if (/[\u0000-\u001F\u007F\s<>"'`\\]/.test(trimmed)) return '';

    if (trimmed.startsWith('@')) {
        const handleMatch = trimmed.match(/^@([a-zA-Z0-9][a-zA-Z0-9_]{2,31})$/);
        return handleMatch ? `https://t.me/${handleMatch[1]}` : '';
    }

    let candidate = trimmed;
    if (/^(?:t\.me|telegram\.me)\/[a-zA-Z0-9_+/-]{2,64}$/i.test(trimmed)) {
        const pathPart = trimmed.replace(/^(?:t\.me|telegram\.me)\//i, '');
        candidate = `https://t.me/${pathPart}`;
    }

    if (!/^https:\/\//i.test(candidate)) return '';

    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'https:') return '';
        if (parsed.username || parsed.password) return '';
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(parsed.hostname) || parsed.hostname.startsWith('.') || parsed.hostname.includes('..')) {
            return '';
        }
        const host = parsed.hostname.toLowerCase();
        if ((host === 't.me' || host === 'telegram.me') && (!parsed.pathname || parsed.pathname === '/')) {
            return '';
        }
        return parsed.href;
    } catch {
        return '';
    }
}

/**
 * Проверяет, ведёт ли ссылка креатора на Telegram (t.me / telegram.me).
 * @param {unknown} rawUrl
 * @returns {boolean}
 */
export function isTelegramUrl(rawUrl) {
    const safe = normalizeCreatorUrl(rawUrl);
    if (!safe) return false;
    try {
        const host = new URL(safe).hostname.toLowerCase();
        return host === 't.me' || host === 'telegram.me' || host.endsWith('.t.me');
    } catch {
        return false;
    }
}

/**
 * Извлекает короткое название/тег Telegram-канала из URL или явного поля channelTitle.
 * @param {unknown} rawUrl
 * @param {unknown} [explicitTitle]
 * @returns {string}
 */
export function extractTelegramChannelTitle(rawUrl, explicitTitle = '') {
    const cleanExplicit = typeof explicitTitle === 'string'
        ? explicitTitle.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64)
        : '';
    if (cleanExplicit) return cleanExplicit;

    const safe = normalizeCreatorUrl(rawUrl);
    if (!safe) return '';
    try {
        const parsed = new URL(safe);
        const host = parsed.hostname.toLowerCase();
        if (host === 't.me' || host === 'telegram.me' || host.endsWith('.t.me')) {
            const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
            const slug = parts[0]?.toLowerCase() === 's' ? (parts[1] || '') : (parts[0] || '');
            if (/^[a-zA-Z0-9_]{3,32}$/.test(slug)) {
                return slug;
            }
        }
    } catch {
        return '';
    }
    return '';
}

/**
 * Строгий белый список URL для src / href / fetch:
 * - https:// (без управляющих символов и пробелов)
 * - http://127.0.0.1 или http://localhost ТОЛЬКО если allowLocalHttp = true
 * - data:image/(png|jpeg|jpg|webp|gif);base64,... ТОЛЬКО если allowDataImage = true
 * - безопасный относительный путь без "..", "\\", "//" и ":"
 * Блокирует javascript:, vbscript:, data:text/html, data:image/svg+xml, file:, about: и др.
 *
 * @param {unknown} rawUrl
 * @param {{ allowLocalHttp?: boolean, allowDataImage?: boolean }} [options]
 * @returns {string}
 */
export function sanitizeUrl(rawUrl, options = {}) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';

    // Блокируем управляющие символы, переводы строк и угловые скобки/кавычки
    if (/[\u0000-\u001F\u007F<>"'`]/.test(trimmed)) return '';

    if (options.allowDataImage && DATA_IMAGE_RE.test(trimmed)) {
        return trimmed.replace(/\s+/g, '');
    }

    // Проверка на наличие схемы
    const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (schemeMatch) {
        const scheme = schemeMatch[1].toLowerCase();
        if (scheme === 'https') {
            try {
                const parsed = new URL(trimmed);
                if (parsed.protocol === 'https:') return parsed.href;
            } catch {
                return '';
            }
            return '';
        }
        if (scheme === 'http' && options.allowLocalHttp) {
            try {
                const parsed = new URL(trimmed);
                if (
                    parsed.protocol === 'http:' &&
                    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
                ) {
                    return parsed.href;
                }
            } catch {
                return '';
            }
        }
        return '';
    }

    // Протокол-относительные //evil.com запрещены
    if (trimmed.startsWith('//') || trimmed.includes('\\')) return '';

    // Относительный локальный путь: запрещаем выход наверх ".." и любые двоеточия
    const cleanRel = trimmed.split('#')[0].split('?')[0];
    if (cleanRel.includes(':')) return '';
    const segments = cleanRel.split('/');
    if (segments.some(seg => seg === '..')) return '';

    return trimmed;
}

export const PREVIEW_KINDS = ['desktop', 'mobile', 'other', 'splash'];
export const MAX_THEME_PREVIEWS = 12;
const VIDEO_EXT_RE = /\.(?:mp4|webm)$/i;

/**
 * Разрешает строго валидный внешний https:// URL без учётных данных и управляющих символов.
 * Любые http:// (включая localhost и локальные сети), относительные пути, data:, javascript: отбрасываются в "".
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function sanitizeHttpsUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || /[\u0000-\u001F\u007F\s<>"'`\\]/.test(trimmed)) return '';
    if (!/^https:\/\//i.test(trimmed)) return '';
    try {
        const u = new URL(trimmed);
        if (u.protocol !== 'https:' || u.username || u.password) return '';
        return u.href;
    } catch {
        return '';
    }
}

/**
 * Строгий белый список для медиа превью (src картинок и видео):
 * - только https:// или относительный путь каталога (http://127.0.0.1|localhost — только при allowLocalHttp);
 * - data:image/... — только для картинок и только при allowDataImage;
 * - видео — только файлы .mp4 / .webm (без data:, blob: и прочих схем).
 * @param {unknown} rawUrl
 * @param {'image' | 'video'} [type]
 * @param {{ allowLocalHttp?: boolean, allowDataImage?: boolean }} [options]
 * @returns {string}
 */
export function sanitizeMediaUrl(rawUrl, type = 'image', options = {}) {
    const isVideo = type === 'video';
    const safe = sanitizeUrl(rawUrl, {
        allowLocalHttp: Boolean(options.allowLocalHttp),
        allowDataImage: !isVideo && Boolean(options.allowDataImage),
    });
    if (!safe) return '';
    if (/^data:/i.test(safe)) return isVideo ? '' : safe;
    if (!isVideo) return safe;
    let pathPart = safe;
    if (/^https?:/i.test(safe)) {
        try {
            pathPart = new URL(safe).pathname;
        } catch {
            return '';
        }
    }
    pathPart = pathPart.split('#')[0].split('?')[0];
    return VIDEO_EXT_RE.test(pathPart) ? safe : '';
}

/**
 * Определяет тип медиа превью: явный type или по расширению файла (mp4/webm → video).
 * @param {unknown} rawType
 * @param {unknown} rawSrc
 * @returns {'image' | 'video'}
 */
export function detectPreviewMediaType(rawType, rawSrc) {
    if (rawType === 'video') return 'video';
    if (rawType === 'image') return 'image';
    const s = typeof rawSrc === 'string' ? rawSrc.split('#')[0].split('?')[0] : '';
    return VIDEO_EXT_RE.test(s) ? 'video' : 'image';
}

/**
 * Нормализует список превью темы из catalog.json v2 (files.previews[]) с обратной совместимостью
 * со старыми files.previewDesktop / files.previewMobile.
 * @param {Record<string, any>} rawFiles
 * @param {string} [baseDirUrl]
 * @param {{ allowLocalHttp?: boolean, allowDataImage?: boolean }} [urlOptions]
 * @returns {{ previews: Array<{ kind: string, type: 'image' | 'video', src: string, poster: string, label: string }>, previewDesktop: string, previewMobile: string, splash: null | { kind: string, type: 'image' | 'video', src: string, poster: string, label: string } }}
 */
export function normalizeThemePreviews(rawFiles, baseDirUrl = './', urlOptions = {}) {
    const files = rawFiles && typeof rawFiles === 'object' ? rawFiles : {};
    const previews = [];
    const seen = new Set();
    const toSafe = (raw, type) => {
        const resolved = resolveAssetUrl(raw, baseDirUrl, {
            allowLocalHttp: Boolean(urlOptions.allowLocalHttp),
            allowDataImage: type === 'image' && Boolean(urlOptions.allowDataImage),
        });
        return resolved ? sanitizeMediaUrl(resolved, type, { allowLocalHttp: true, allowDataImage: Boolean(urlOptions.allowDataImage) }) : '';
    };
    const add = (rawKind, rawType, rawSrc, extra = {}, atStart = false) => {
        if (previews.length >= MAX_THEME_PREVIEWS) return;
        const kind = PREVIEW_KINDS.includes(rawKind) ? rawKind : 'other';
        const type = detectPreviewMediaType(rawType, rawSrc);
        const src = toSafe(rawSrc, type);
        if (!src || seen.has(src)) return;
        seen.add(src);
        const poster = type === 'video' && extra.poster ? toSafe(extra.poster, 'image') : '';
        const label = String(extra.label || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 40);
        const item = { kind, type, src, poster, label };
        if (atStart) previews.unshift(item);
        else previews.push(item);
    };

    if (Array.isArray(files.previews)) {
        for (const p of files.previews) {
            if (typeof p === 'string') add('other', '', p);
            else if (p && typeof p === 'object') add(p.kind, p.type, p.src, p);
        }
    }
    const legacyMobile = toSafe(files.previewMobile, 'image');
    const legacyDesktop = toSafe(files.previewDesktop, 'image');
    if (legacyMobile && !seen.has(legacyMobile)) add('mobile', 'image', files.previewMobile, {}, true);
    if (legacyDesktop && !seen.has(legacyDesktop)) add('desktop', 'image', files.previewDesktop, {}, true);
    if (files.splash && !previews.some(p => p.kind === 'splash')) {
        if (typeof files.splash === 'string') add('splash', '', files.splash);
        else if (typeof files.splash === 'object') add('splash', files.splash.type, files.splash.src, files.splash);
    }

    const firstImage = kind => previews.find(p => p.kind === kind && p.type === 'image')?.src || '';
    return {
        previews,
        previewDesktop: legacyDesktop || firstImage('desktop') || firstImage('other'),
        previewMobile: legacyMobile || firstImage('mobile'),
        splash: previews.find(p => p.kind === 'splash') || null,
    };
}

/**
 * Нормализует массив обоев темы `files.wallpapers[]` с обратной совместимостью
 * с `files.wallpaperDesktop` / `files.wallpaperMobile`.
 * @param {Record<string, any>} rawFiles
 * @param {string} [baseDirUrl]
 * @param {{ allowLocalHttp?: boolean, allowDataImage?: boolean }} [urlOptions]
 * @param {{ desktopName?: string, mobileName?: string } | null} [pairedCap]
 * @param {string} [slug]
 */
export function normalizeThemeWallpapers(rawFiles, baseDirUrl = './', urlOptions = {}, pairedCap = null, slug = 'theme') {
    const files = rawFiles && typeof rawFiles === 'object' ? rawFiles : {};
    const out = [];
    const seen = new Set();
    const toSafe = raw => {
        const resolved = resolveAssetUrl(raw, baseDirUrl, {
            allowLocalHttp: Boolean(urlOptions.allowLocalHttp),
            allowDataImage: Boolean(urlOptions.allowDataImage),
        });
        return resolved ? sanitizeMediaUrl(resolved, 'image', { allowLocalHttp: true, allowDataImage: Boolean(urlOptions.allowDataImage) }) : '';
    };
    const safeFilename = (raw, fallback) =>
        String(raw || fallback || '')
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
            .replace(/^\.+/, '')
            .trim()
            .slice(0, 110) || fallback;
    const add = (rawItem, fallbackDevice = 'any', fallbackLabel = '', fallbackName = '') => {
        if (out.length >= 12) return;
        const obj = typeof rawItem === 'string' ? { src: rawItem } : (rawItem && typeof rawItem === 'object' ? rawItem : null);
        if (!obj) return;
        const src = toSafe(obj.src);
        if (!src || seen.has(src)) return;
        seen.add(src);
        const rawDev = typeof obj.device === 'string' ? obj.device.trim().toLowerCase() : fallbackDevice;
        const device = ['desktop', 'mobile', 'any'].includes(rawDev) ? rawDev : 'any';
        const label = String(obj.label || fallbackLabel || (device === 'mobile' ? 'Для телефона' : device === 'desktop' ? 'Для ПК' : 'Обои'))
            .replace(/[\u0000-\u001F\u007F]/g, '')
            .trim()
            .slice(0, 64);
        const extMatch = src.split('#')[0].split('?')[0].match(/\.(jpe?g|png|webp|gif)$/i);
        const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '.jpg';
        const defaultName = `${slug}-bg-${out.length + 1}${ext}`;
        const filename = safeFilename(obj.filename || fallbackName, defaultName);
        const id = sanitizeSlug(obj.id || `${slug}-wp-${out.length + 1}`, `wp-${out.length + 1}`);
        out.push({ id, label, src, device, filename });
    };

    if (Array.isArray(files.wallpapers)) {
        for (const w of files.wallpapers) add(w, 'any');
    }
    if (files.wallpaperDesktop) {
        add(files.wallpaperDesktop, 'desktop', 'Для ПК', pairedCap?.desktopName || `${slug}-desktop.jpg`);
    }
    if (files.wallpaperMobile) {
        add(files.wallpaperMobile, 'mobile', 'Для телефона', pairedCap?.mobileName || `${slug}-mobile.jpg`);
    }
    return out;
}

/**
 * Нормализует один свой цвет { id?, label, hex } из catalog.colors[] или theme.customColors[].
 * @param {unknown} raw
 * @returns {null | { id: string, label: string, hex: string }}
 */
export function normalizeCustomColor(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const c = /** @type {Record<string, any>} */ (raw);
    const hex = sanitizeHexColor(c.hex, '');
    if (!hex) return null;
    const id = typeof c.id === 'string' && CATEGORY_ID_RE.test(c.id.trim().toLowerCase()) ? c.id.trim().toLowerCase() : '';
    const label = String(c.label || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 32) || hex;
    return { id, label, hex };
}

/**
 * Безопасно склеивает относительный путь ассета из catalog.json с базовым каталогом витрины.
 * @param {unknown} assetPath
 * @param {string} [baseDirUrl]
 * @param {{ allowLocalHttp?: boolean, allowDataImage?: boolean }} [options]
 * @returns {string}
 */
export function resolveAssetUrl(assetPath, baseDirUrl = './', options = {}) {
    const safe = sanitizeUrl(assetPath, options);
    if (!safe) return '';
    if (/^(?:https?:|data:image\/)/i.test(safe) || safe.startsWith('/')) {
        return safe;
    }
    const cleanRel = safe.replace(/^\.\//, '');
    const base = String(baseDirUrl || './').trim() || './';
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    const joined = `${normalizedBase}${cleanRel}`;
    return sanitizeUrl(joined, { allowLocalHttp: true, allowDataImage: options.allowDataImage });
}

/**
 * Снимает CSS-комментарии и раскрывает CSS hex-эскейпы (\40import -> @import),
 * чтобы обфускация не могла обойти проверку безопасности CSS.
 * @param {string} css
 * @returns {string}
 */
export function decodeCssObfuscation(css) {
    const withoutComments = String(css ?? '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\\\r?\n/g, '');

    return withoutComments
        .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex) => {
            const cp = Number.parseInt(hex, 16);
            if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
                return ' ';
            }
            return String.fromCodePoint(cp);
        })
        .replace(/\\([^\r\n0-9a-fA-F])/g, '$1');
}

/**
 * Заменяет все внешние http://, https://, // и опасные схемы внутри url(...) с учётом кавычек и пробелов.
 * @param {string} cssText
 * @param {string[]} warnings
 * @returns {string}
 */
function scrubDangerousCssUrls(cssText, warnings) {
    const SAFE_TRANSPARENT_GIF = 'url("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")';
    const lower = cssText.toLowerCase();
    let out = '';
    let idx = 0;

    while (idx < cssText.length) {
        const found = lower.indexOf('url(', idx);
        if (found === -1) {
            out += cssText.slice(idx);
            break;
        }
        if (found > 0 && /[a-z0-9_-]/i.test(cssText[found - 1])) {
            out += cssText.slice(idx, found + 4);
            idx = found + 4;
            continue;
        }

        out += cssText.slice(idx, found);
        let p = found + 4;
        while (p < cssText.length && /\s/.test(cssText[p])) p++;

        const quote = cssText[p] === '"' || cssText[p] === "'" ? cssText[p] : null;
        if (quote) p++;

        let rawVal = '';
        let closedEnd = -1;

        if (quote) {
            while (p < cssText.length) {
                const ch = cssText[p];
                if (ch === '\\' && p + 1 < cssText.length) {
                    rawVal += '\\' + cssText[p + 1];
                    p += 2;
                    continue;
                }
                if (ch === quote) {
                    p++;
                    while (p < cssText.length && /\s/.test(cssText[p])) p++;
                    if (cssText[p] === ')') {
                        closedEnd = p + 1;
                    }
                    break;
                }
                rawVal += ch;
                p++;
            }
        } else {
            let depth = 1;
            while (p < cssText.length) {
                const ch = cssText[p];
                if (ch === '\\' && p + 1 < cssText.length) {
                    rawVal += '\\' + cssText[p + 1];
                    p += 2;
                    continue;
                }
                if (ch === '(') depth++;
                else if (ch === ')') {
                    depth--;
                    if (depth === 0) {
                        closedEnd = p + 1;
                        break;
                    }
                }
                rawVal += ch;
                p++;
            }
        }

        if (closedEnd === -1) {
            // Незакрытый url( — нейтрализуем до конца строки
            warnings.push('Нейтрализован незакрытый CSS url(.');
            out += SAFE_TRANSPARENT_GIF;
            break;
        }

        const decodedVal = decodeCssObfuscation(rawVal).trim();
        const isSafeFontDataUrl =
            /^data\s*:\s*(?:font\/(?:ttf|otf|woff|woff2)|application\/(?:font-woff|font-woff2|x-font-ttf|x-font-opentype|vnd\.ms-fontobject))\s*;\s*base64\s*,\s*[A-Za-z0-9+/=\s]+$/i.test(
                decodedVal
            );
        const isExternalNet = /^(?:https?:)?\/\//i.test(decodedVal);
        const isBadScheme =
            !isSafeFontDataUrl &&
            /^(?:javascript|vbscript|file|about)\s*:|^data\s*:\s*(?!image\/(?:png|jpeg|jpg|webp|gif|svg\+xml))/i.test(decodedVal);
        const hasDangerousSvg = /^data\s*:\s*image\/svg\+xml/i.test(decodedVal) && isDangerousSvgDataUrl(decodedVal);

        if (isExternalNet || isBadScheme || hasDangerousSvg) {
            warnings.push(`Заблокирован опасный или внешний ресурс в CSS url(): ${decodedVal.slice(0, 48)}`);
            out += SAFE_TRANSPARENT_GIF;
        } else {
            out += cssText.slice(found, closedEnd);
        }
        idx = closedEnd;
    }

    return out;
}

function decodeURIComponentSafe(val) {
    try {
        return decodeURIComponent(val);
    } catch {
        return val;
    }
}

function decodeBase64Utf8Safe(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    try {
        if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
            return Buffer.from(clean, 'base64').toString('utf8');
        }
        if (typeof atob === 'function') {
            const bin = atob(clean);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            if (typeof TextDecoder === 'function') {
                return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
            }
            return bin;
        }
    } catch {
        return null;
    }
    return null;
}

const DANGEROUS_SVG_CONTENT_RE =
    /<\s*script\b|<\s*foreignobject\b|\bon[a-z]+\s*=|(?:javascript|vbscript)\s*:|data\s*:\s*text\/html|(?:href|src)\s*=\s*["']?\s*(?:https?:|\/\/)|url\s*\(\s*["']?\s*(?:https?:|\/\/)|@import\b/i;

function isDangerousSvgDataUrl(dataUrl) {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return true;
    const header = dataUrl.slice(0, commaIdx).toLowerCase();
    const payload = dataUrl.slice(commaIdx + 1);
    let decoded = '';
    if (header.includes(';base64')) {
        const b64Decoded = decodeBase64Utf8Safe(payload);
        if (b64Decoded === null) return true;
        decoded = b64Decoded;
    } else {
        decoded = decodeURIComponentSafe(payload);
    }
    const compact = decoded.replace(/\0/g, '');
    return DANGEROUS_SVG_CONTENT_RE.test(compact);
}

/**
 * Нейтрализует внешние строковые URL, data:text/html, опасные SVG и обфусцированные строки внутри image-set() / -webkit-image-set().
 * @param {string} cssText
 * @param {string[]} warnings
 * @returns {string}
 */
function scrubDangerousImageSets(cssText, warnings) {
    const SAFE_TRANSPARENT_GIF = 'url("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")';
    const re = /(?:-webkit-)?image-set\s*\(/gi;
    let out = '';
    let idx = 0;
    let match;

    while ((match = re.exec(cssText)) !== null) {
        const found = match.index;
        if (found > 0 && /[a-z0-9_-]/i.test(cssText[found - 1])) {
            continue;
        }

        out += cssText.slice(idx, found);
        let p = found + match[0].length;
        let depth = 1;
        let quote = null;
        let closedEnd = -1;

        while (p < cssText.length) {
            const ch = cssText[p];
            if (ch === '\\' && p + 1 < cssText.length) {
                p += 2;
                continue;
            }
            if (quote) {
                if (ch === quote) quote = null;
                p++;
                continue;
            }
            if (ch === '"' || ch === "'") {
                quote = ch;
                p++;
                continue;
            }
            if (ch === '(') depth++;
            else if (ch === ')') {
                depth--;
                if (depth === 0) {
                    closedEnd = p + 1;
                    break;
                }
            }
            p++;
        }

        if (closedEnd === -1) {
            warnings.push('Нейтрализован незакрытый CSS image-set(.');
            out += SAFE_TRANSPARENT_GIF;
            idx = cssText.length;
            break;
        }

        const inner = cssText.slice(found + match[0].length, closedEnd - 1);
        let blocked = false;
        const stringRe = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g;
        let sm;
        while ((sm = stringRe.exec(inner)) !== null) {
            const rawStr = sm[1] !== undefined ? sm[1] : sm[2];
            const decodedVal = decodeCssObfuscation(rawStr).trim();
            const isExternalNet = /^(?:https?:)?\/\//i.test(decodedVal);
            const isBadScheme = /^(?:javascript|vbscript|file|about)\s*:|^data\s*:\s*(?!image\/(?:png|jpeg|jpg|webp|gif|svg\+xml))/i.test(decodedVal);
            const hasDangerousSvg = /^data\s*:\s*image\/svg\+xml/i.test(decodedVal) && isDangerousSvgDataUrl(decodedVal);
            const isObfuscatedUrl = rawStr.includes('\\') && /(?:https?:|\/\/|data\s*:|javascript\s*:)/i.test(decodedVal);
            if (isExternalNet || isBadScheme || hasDangerousSvg || isObfuscatedUrl) {
                blocked = true;
                break;
            }
        }

        if (!blocked) {
            const decodedInner = decodeCssObfuscation(inner);
            if (/(?:https?:\/\/|(?<![a-z0-9:])\/\/|data\s*:\s*text\/html|(?:javascript|vbscript)\s*:)/i.test(decodedInner)) {
                blocked = true;
            }
        }

        if (blocked) {
            warnings.push('Заблокирован опасный или внешний ресурс в CSS image-set().');
            out += SAFE_TRANSPARENT_GIF;
        } else {
            out += cssText.slice(found, closedEnd);
        }
        idx = closedEnd;
        re.lastIndex = closedEnd;
    }

    if (idx < cssText.length) {
        out += cssText.slice(idx);
    }
    return out;
}

/**
 * Очищает CSS скачиваемой/экспортируемой темы от любых опасных конструкций:
 * - убирает UTF-8 BOM
 * - снимает обфускацию CSS-комментариями и hex-эскейпами (\40import, разбитый url) при обнаружении угроз
 * - вырезает любые @import (включая @import"..." без пробела и \40import)
 * - блокирует javascript:, vbscript:, data:text/html, expression(), -moz-binding, behavior:, </style, <script
 * - очищает внешние http(s):// и протокол-относительные // внутри CSS url(...) (включая URL с пробелами)
 *
 * @param {unknown} rawCss
 * @returns {{ css: string, warnings: string[] }}
 */
export function sanitizeThemeCss(rawCss) {
    const warnings = [];
    if (typeof rawCss !== 'string') return { css: '', warnings };

    let css = rawCss.replace(/^\uFEFF/, '');
    const SAFE_GOOGLE_FONTS_IMPORT_RE =
        /^@import\s+url\(\s*(['"]?)(https:\/\/fonts\.googleapis\.com\/css2?\?[A-Za-z0-9_.,:;+&=@%/-]+)\1\s*\)\s*;?$/i;
    const savedFontImports = [];

    // Сохраняем только чистые, не-обфусцированные @import Google Fonts из исходного CSS (до деобфускации!)
    if (/@import/i.test(css)) {
        css = css.replace(/@import\s*url\([^)]*\)\s*;?/gi, match => {
            const trimmed = match.trim();
            if (SAFE_GOOGLE_FONTS_IMPORT_RE.test(trimmed)) {
                const token = `__STTG_SAFE_GFONT_${savedFontImports.length}__`;
                savedFontImports.push(trimmed.endsWith(';') ? trimmed : `${trimmed};`);
                return token;
            }
            return match;
        });
    }

    const deobf = decodeCssObfuscation(css);

    // Если в деобфусцированном CSS есть следы обфусцированных директив/конструкций, которых не видно напрямую — работаем по деобфусцированной версии
    const hasObfuscatedThreat =
        (/@import/i.test(deobf) && !/@import/i.test(css)) ||
        (/\burl\s*\(/i.test(deobf) && (deobf.match(/\burl\s*\(/gi) || []).length > (css.match(/\burl\s*\(/gi) || []).length) ||
        (/(?:-webkit-)?image-set\s*\(/i.test(deobf) &&
            (deobf.match(/(?:-webkit-)?image-set\s*\(/gi) || []).length > (css.match(/(?:-webkit-)?image-set\s*\(/gi) || []).length) ||
        (/(?:https?:\/\/|\/\/|data\s*:\s*text\/html)/i.test(deobf) &&
            !/(?:https?:\/\/|\/\/|data\s*:\s*text\/html)/i.test(css)) ||
        (/(?:javascript|vbscript)\s*:|expression\s*\(|-moz-binding\s*:|(?:^|[;{\s])behavior\s*:/i.test(deobf) &&
            !/(?:javascript|vbscript)\s*:|expression\s*\(|-moz-binding\s*:|(?:^|[;{\s])behavior\s*:/i.test(css));

    if (hasObfuscatedThreat) {
        warnings.push('Раскрыта CSS-обфускация (комментарии/hex-эскейпы) для очистки.');
        css = deobf;
    }

    if (/@import/i.test(css)) {
        warnings.push('Удалены внешние директивы @import (защита приватности IP).');
        css = css.replace(/@import\s*(?:url\([^)]*\)|['"][^'"]*['"])[^;{}\r\n]*;?/gi, '/* @import removed by STTG */');
        // На случай нестандартного @import без закрывающей кавычки
        css = css.replace(/@import\b[^;\r\n]*;?/gi, '/* @import removed by STTG */');
    }

    css = scrubDangerousCssUrls(css, warnings);
    css = scrubDangerousImageSets(css, warnings);

    for (let i = 0; i < savedFontImports.length; i++) {
        css = css.replace(`__STTG_SAFE_GFONT_${i}__`, savedFontImports[i]);
    }

    if (/(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(css)) {
        warnings.push('Заблокированы опасные схемы javascript:/vbscript:/data:text/html.');
        css = css.replace(/(?:javascript|vbscript)\s*:/gi, 'blocked:');
        css = css.replace(/data\s*:\s*text\/html/gi, 'blocked:text/plain');
    }

    if (/expression\s*\(|-moz-binding\s*:|(?:^|[;{\s])behavior\s*:/i.test(css)) {
        warnings.push('Удалены устаревшие исполняемые CSS-конструкции.');
        css = css.replace(/expression\s*\(/gi, 'noop(');
        css = css.replace(/-moz-binding\s*:/gi, '--blocked-binding:');
        css = css.replace(/(^|[;{\s])behavior\s*:/gi, '$1--blocked-behavior:');
    }

    if (/<\/?style|<\/?script/i.test(css)) {
        warnings.push('Экранированы HTML-теги внутри CSS.');
        css = css.replace(/<\/?(?:style|script)/gi, '/* tag-blocked */');
    }

    return { css, warnings };
}

/**
 * Проверяет баланс фигурных скобок { } в CSS (игнорируя строки и комментарии).
 * @param {string} css
 * @returns {{ balanced: boolean, openCount: number, closeCount: number }}
 */
export function checkCssBracesBalance(css) {
    let openCount = 0;
    let closeCount = 0;
    let inSingle = false;
    let inDouble = false;
    let inComment = false;
    const s = String(css || '');

    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        const next = s[i + 1];

        if (inComment) {
            if (ch === '*' && next === '/') {
                inComment = false;
                i++;
            }
            continue;
        }
        if (!inSingle && !inDouble && ch === '/' && next === '*') {
            inComment = true;
            i++;
            continue;
        }
        if (!inDouble && ch === "'" && s[i - 1] !== '\\') {
            inSingle = !inSingle;
            continue;
        }
        if (!inSingle && ch === '"' && s[i - 1] !== '\\') {
            inDouble = !inDouble;
            continue;
        }
        if (inSingle || inDouble) continue;

        if (ch === '{') openCount++;
        else if (ch === '}') closeCount++;
    }

    return {
        balanced: openCount === closeCount,
        openCount,
        closeCount,
    };
}

const ST_THEME_BOOL_KEYS = [
    'fast_ui_mode',
    'waifuMode',
    'noShadows',
    'timer_enabled',
    'timestamps_enabled',
    'timestamp_model_icon',
    'mesIDDisplay_enabled',
    'hideChatAvatars_enabled',
    'message_token_count_enabled',
    'expand_message_actions',
    'enableZenSliders',
    'enableLabMode',
    'hotswap_enabled',
    'bogus_folders',
    'zoomed_avatar_magnification',
    'reduced_motion',
    'compact_input_area',
    'show_swipe_num_all_messages',
    'click_to_edit',
];

const ST_THEME_NUM_KEYS = [
    ['blur_strength', 10, 0, 100],
    ['shadow_width', 2, 0, 20],
    ['font_scale', 1, 0.5, 2.5],
    ['avatar_style', 0, 0, 4],
    ['chat_display', 0, 0, 4],
    ['chat_width', 50, 20, 100],
];

const ST_THEME_COLOR_KEYS = [
    ['main_text_color', 'rgba(220, 220, 210, 1)'],
    ['italics_text_color', 'rgba(155, 155, 155, 1)'],
    ['underline_text_color', 'rgba(188, 231, 207, 1)'],
    ['quote_text_color', 'rgba(225, 138, 36, 1)'],
    ['blur_tint_color', 'rgba(23, 23, 23, 0.9)'],
    ['chat_tint_color', 'rgba(23, 23, 23, 0.8)'],
    ['user_mes_blur_tint_color', 'rgba(30, 30, 30, 0.85)'],
    ['bot_mes_blur_tint_color', 'rgba(20, 20, 20, 0.85)'],
    ['shadow_color', 'rgba(0, 0, 0, 0.5)'],
    ['border_color', 'rgba(0, 0, 0, 0.3)'],
];

/**
 * Белый список свойств темы SillyTavern: отбрасывает любые лишние поля и санитизирует custom_css.
 * @param {unknown} raw
 * @param {string} [fallbackName]
 * @returns {{ theme: Record<string, any>, warnings: string[] }}
 */
export function sanitizeStThemeObject(raw, fallbackName = 'Тема из витрины') {
    if (!raw || typeof raw !== 'object') {
        throw new Error('Некорректный JSON-объект темы SillyTavern.');
    }
    const src = /** @type {Record<string, any>} */ (raw);
    const rawName = typeof src.name === 'string' ? src.name.trim() : '';
    const cleanName = (rawName || fallbackName).replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').trim().slice(0, 120) || fallbackName;

    /** @type {Record<string, any>} */
    const out = { name: cleanName };

    for (const [key, defVal] of ST_THEME_COLOR_KEYS) {
        out[key] = sanitizeStColor(src[key], defVal);
    }

    for (const [key, defVal, minVal, maxVal] of ST_THEME_NUM_KEYS) {
        const num = Number(src[key]);
        out[key] = Number.isFinite(num) ? Math.min(maxVal, Math.max(minVal, num)) : defVal;
    }

    for (const key of ST_THEME_BOOL_KEYS) {
        out[key] = Boolean(src[key]);
    }

    const allowedToastr = new Set([
        'toast-top-right',
        'toast-top-left',
        'toast-top-center',
        'toast-top-full-width',
        'toast-bottom-right',
        'toast-bottom-left',
        'toast-bottom-center',
        'toast-bottom-full-width',
    ]);
    out.toastr_position = allowedToastr.has(src.toastr_position) ? src.toastr_position : 'toast-top-right';
    out.media_display = src.media_display === 'grid' ? 'grid' : 'list';

    const { css, warnings } = sanitizeThemeCss(typeof src.custom_css === 'string' ? src.custom_css : '');
    out.custom_css = css;

    return { theme: out, warnings };
}

/**
 * Нормализует и очищает объект catalog.json при загрузке из любого источника.
 * @param {unknown} rawCatalog
 * @param {string} [baseDirUrl]
 * @param {{ allowLocalHttp?: boolean, allowDataImage?: boolean }} [urlOptions]
 */
export function normalizeCatalog(rawCatalog, baseDirUrl = './', urlOptions = {}) {
    if (!rawCatalog || typeof rawCatalog !== 'object') {
        throw new Error('Каталог тем пуст или имеет неверный формат JSON.');
    }
    const src = /** @type {Record<string, any>} */ (rawCatalog);
    const rawThemes = Array.isArray(src.themes) ? src.themes : [];
    const rawAuthors = Array.isArray(src.authors) ? src.authors : [];
    const rawCategories = Array.isArray(src.categories) ? src.categories : [];
    const rawColors = Array.isArray(src.colors) ? src.colors : [];

    const colorsMap = new Map();
    for (const rc of rawColors) {
        const c = normalizeCustomColor(rc);
        if (!c || !c.id || ALLOWED_COLORS.has(c.id) || c.id === 'all' || colorsMap.has(c.id)) continue;
        colorsMap.set(c.id, c);
        if (colorsMap.size >= 48) break;
    }

    const categoriesMap = new Map();
    for (const baseCat of DEFAULT_CATEGORIES) {
        categoriesMap.set(baseCat.id, { id: baseCat.id, label: baseCat.label });
    }
    for (const c of rawCategories) {
        if (!c || typeof c !== 'object') continue;
        const cid = typeof c.id === 'string' ? c.id.trim().toLowerCase() : '';
        const clabel = String(c.label || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 48);
        if (CATEGORY_ID_RE.test(cid) && clabel) {
            categoriesMap.set(cid, { id: cid, label: clabel });
        }
    }

    const authorsMap = new Map();
    const authors = [];

    for (const a of rawAuthors) {
        if (!a || typeof a !== 'object') continue;
        const id = sanitizeSlug(a.id || a.handle || a.name, 'author');
        const name = String(a.name || id).trim().slice(0, 64);
        const rawHandle = String(a.handle || `@${id}`).trim().slice(0, 48);
        const handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
        const safeAuthorUrl = normalizeCreatorUrl(a.url);
        const channelTitle = extractTelegramChannelTitle(safeAuthorUrl, a.channelTitle);
        const authorObj = {
            id,
            name,
            handle,
            verified: Boolean(a.verified),
            isDemo: Boolean(a.isDemo),
            role: String(a.role || (a.verified ? 'Проверенный автор' : 'Автор тем')).trim().slice(0, 80),
            bio: String(a.bio || '').trim().slice(0, 280),
            url: safeAuthorUrl,
            channelTitle,
            accentColor: sanitizeHexColor(a.accentColor, '#eb5e91'),
            avatar: a.avatar ? resolveAssetUrl(a.avatar, baseDirUrl, urlOptions) : '',
        };
        if (!authorsMap.has(id)) {
            authorsMap.set(id, authorObj);
            authors.push(authorObj);
        }
    }

    const themes = [];
    for (const t of rawThemes) {
        if (!t || typeof t !== 'object') continue;
        const slug = sanitizeSlug(t.slug || t.id || t.title, `theme-${themes.length + 1}`);
        const id = sanitizeSlug(t.id || slug, slug);
        const title = String(t.title || slug).trim().slice(0, 100);
        const stThemeName = String(t.stThemeName || title).trim().slice(0, 120);
        const description = String(t.description || '').trim().slice(0, 420);
        const version = String(t.version || '1.0.0').replace(/[^0-9a-zA-Z._+-]/g, '').slice(0, 24) || '1.0.0';
        const publishedAt = typeof t.publishedAt === 'string' ? t.publishedAt.trim().slice(0, 40) : '';

        const rawAuthor = t.author && typeof t.author === 'object' ? t.author : {};
        const authorId = sanitizeSlug(rawAuthor.id || rawAuthor.handle || rawAuthor.name || 'community', 'community');
        const rawThemeAuthorUrl = normalizeCreatorUrl(rawAuthor.url);
        let knownAuthor = authorsMap.get(authorId);
        if (!knownAuthor) {
            const aName = String(rawAuthor.name || authorId).trim().slice(0, 64);
            const rawH = String(rawAuthor.handle || `@${authorId}`).trim().slice(0, 48);
            knownAuthor = {
                id: authorId,
                name: aName,
                handle: rawH.startsWith('@') ? rawH : `@${rawH}`,
                verified: Boolean(rawAuthor.verified),
                isDemo: Boolean(t.isDemoCreator),
                role: 'Автор сообщества',
                bio: '',
                url: rawThemeAuthorUrl,
                channelTitle: extractTelegramChannelTitle(rawThemeAuthorUrl, rawAuthor.channelTitle),
                accentColor: '#7c8599',
                avatar: '',
            };
            authorsMap.set(authorId, knownAuthor);
            authors.push(knownAuthor);
        } else if (!knownAuthor.url && rawThemeAuthorUrl) {
            knownAuthor.url = rawThemeAuthorUrl;
            knownAuthor.channelTitle = extractTelegramChannelTitle(rawThemeAuthorUrl, rawAuthor.channelTitle || knownAuthor.channelTitle);
        }

        const themeAuthorUrl = rawThemeAuthorUrl || knownAuthor.url;
        const themeChannelTitle = extractTelegramChannelTitle(
            themeAuthorUrl,
            rawAuthor.channelTitle || knownAuthor.channelTitle
        );

        const collection =
            typeof t.collection === 'string'
                ? t.collection.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64)
                : '';

        let series = null;
        if (t.series && typeof t.series === 'object' && t.series.id) {
            series = {
                id: sanitizeSlug(t.series.id, 'series'),
                title: String(t.series.title || title).trim().slice(0, 100),
                variantLabel: String(t.series.variantLabel || title).trim().slice(0, 40),
                variantColor: sanitizeHexColor(t.series.variantColor, '#c93b3b'),
                order: Number.isFinite(Number(t.series.order)) ? Number(t.series.order) : 99,
            };
        }

        const styles = [];
        if (Array.isArray(t.styles)) {
            for (const rawStyle of t.styles) {
                const sid = typeof rawStyle === 'string' ? rawStyle.trim().toLowerCase() : '';
                if (!CATEGORY_ID_RE.test(sid)) continue;
                if (!styles.includes(sid)) styles.push(sid);
                if (!categoriesMap.has(sid)) {
                    categoriesMap.set(sid, { id: sid, label: formatCategoryFallbackLabel(sid) });
                }
            }
        }
        const customColors = [];
        if (Array.isArray(t.customColors)) {
            for (const rc of t.customColors) {
                const c = normalizeCustomColor(rc);
                if (!c || customColors.some(x => x.hex.toLowerCase() === c.hex.toLowerCase())) continue;
                customColors.push(c);
                if (c.id && !ALLOWED_COLORS.has(c.id) && c.id !== 'all' && !colorsMap.has(c.id) && colorsMap.size < 48) {
                    colorsMap.set(c.id, { ...c });
                }
                if (customColors.length >= 8) break;
            }
        }
        const colors = [];
        if (Array.isArray(t.colors)) {
            for (const rawColor of t.colors) {
                const cid = String(rawColor || '').trim().toLowerCase();
                if ((ALLOWED_COLORS.has(cid) || colorsMap.has(cid)) && !colors.includes(cid)) colors.push(cid);
            }
        }
        for (const c of customColors) {
            if (c.id && colorsMap.has(c.id) && !colors.includes(c.id)) colors.push(c.id);
        }
        const palette = Array.isArray(t.palette)
            ? t.palette.slice(0, 6).map(c => sanitizeHexColor(c, '')).filter(Boolean)
            : [];
        while (palette.length < 5) {
            palette.push(['#181b23', '#282d3a', '#eb5e91', '#4d6f53', '#f3eee5'][palette.length]);
        }

        const tags = Array.isArray(t.tags)
            ? t.tags.slice(0, 10).map(tag => String(tag || '').trim().slice(0, 36)).filter(Boolean)
            : [];

        const rawFeat = t.features && typeof t.features === 'object' ? t.features : {};
        const rawPlatform = typeof rawFeat.platform === 'string' ? rawFeat.platform.trim().toLowerCase() : '';
        const platform = ['desktop', 'mobile', 'both'].includes(rawPlatform)
            ? rawPlatform
            : (rawFeat.hasMobile === false ? 'desktop' : 'both');
        const minimalismFlag = Boolean(rawFeat.minimalism || rawFeat.designStyle === 'minimal' || styles.includes('minimalism'));
        const rawDesignStyle = typeof rawFeat.designStyle === 'string' ? rawFeat.designStyle.trim().toLowerCase() : '';
        const designStyle = ['minimal', 'detailed'].includes(rawDesignStyle)
            ? rawDesignStyle
            : (minimalismFlag ? 'minimal' : 'detailed');
        const features = {
            animated: Boolean(rawFeat.animated),
            minimalism: designStyle === 'minimal',
            designStyle,
            platform,
            hasSplash: Boolean(rawFeat.hasSplash),
            hasMobile: platform !== 'desktop',
        };
        const rawFilesForPreviews = t.files && typeof t.files === 'object' ? t.files : {};
        const media = normalizeThemePreviews(rawFilesForPreviews, baseDirUrl, urlOptions);
        if (media.splash) features.hasSplash = true;

        const rawCap = t.capabilities && typeof t.capabilities === 'object' ? t.capabilities : {};
        const capabilities = {
            collapsibleTopBar: rawCap.collapsibleTopBar
                ? {
                      enabled: Boolean(
                          typeof rawCap.collapsibleTopBar === 'object'
                              ? rawCap.collapsibleTopBar.enabled !== false
                              : rawCap.collapsibleTopBar
                      ),
                      label: String(rawCap.collapsibleTopBar?.label || '[· v ·]').trim().slice(0, 18),
                  }
                : null,
            loadingSplash: rawCap.loadingSplash
                ? {
                      enabled: Boolean(
                          typeof rawCap.loadingSplash === 'object'
                              ? rawCap.loadingSplash.enabled !== false
                              : rawCap.loadingSplash
                      ),
                      title: String(rawCap.loadingSplash?.title || title).trim().slice(0, 48),
                      subtitle: String(rawCap.loadingSplash?.subtitle || '').trim().slice(0, 64),
                      accentColor: sanitizeHexColor(rawCap.loadingSplash?.accentColor, palette[2] || '#c93b3b'),
                      localVariant: String(rawCap.loadingSplash?.localVariant || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 16),
                  }
                : null,
            customCssSpoiler: Boolean(rawCap.customCssSpoiler),
            editScrollLock: Boolean(rawCap.editScrollLock),
            pairedWallpapers: rawCap.pairedWallpapers
                ? {
                      enabled: Boolean(
                          typeof rawCap.pairedWallpapers === 'object'
                              ? rawCap.pairedWallpapers.enabled !== false
                              : rawCap.pairedWallpapers
                      ),
                      desktopName: String(rawCap.pairedWallpapers?.desktopName || `${slug}-desktop.jpg`).replace(/[<>:"/\\|?*]/g, '').slice(0, 100),
                      mobileName: String(rawCap.pairedWallpapers?.mobileName || `${slug}-mobile.jpg`).replace(/[<>:"/\\|?*]/g, '').slice(0, 100),
                  }
                : null,
        };

        const rawFiles = t.files && typeof t.files === 'object' ? t.files : {};
        const wallpapers = normalizeThemeWallpapers(rawFiles, baseDirUrl, urlOptions, capabilities.pairedWallpapers, slug);
        const wpDesk = resolveAssetUrl(rawFiles.wallpaperDesktop, baseDirUrl, urlOptions)
            || wallpapers.find(w => w.device === 'desktop')?.src
            || wallpapers[0]?.src
            || '';
        const wpMob = resolveAssetUrl(rawFiles.wallpaperMobile, baseDirUrl, urlOptions)
            || wallpapers.find(w => w.device === 'mobile')?.src
            || '';
        const files = {
            themeJson: resolveAssetUrl(rawFiles.themeJson, baseDirUrl, urlOptions),
            previewDesktop: media.previewDesktop,
            previewMobile: media.previewMobile,
            previews: media.previews,
            splash: media.splash,
            wallpaperDesktop: wpDesk,
            wallpaperMobile: wpMob,
            wallpapers,
            sizeBytes: Math.max(0, Number(rawFiles.sizeBytes) || 0),
        };

        themes.push({
            id,
            slug,
            stThemeName,
            title,
            description,
            version,
            publishedAt,
            isNew: Boolean(t.isNew),
            isDemoCreator: Boolean(t.isDemoCreator || knownAuthor.isDemo),
            author: {
                id: knownAuthor.id,
                name: knownAuthor.name,
                handle: knownAuthor.handle,
                url: themeAuthorUrl,
                channelTitle: themeChannelTitle,
                verified: knownAuthor.verified,
            },
            series,
            collection,
            styles,
            colors,
            customColors,
            palette,
            tags,
            features,
            capabilities,
            files,
        });
    }

    return {
        schemaVersion: Number(src.schemaVersion) || 1,
        catalogVersion: String(src.catalogVersion || '1.0.0').trim().slice(0, 32),
        updatedAt: String(src.updatedAt || '').trim().slice(0, 40),
        title: String(src.title || 'Тематека · Themateka').trim().slice(0, 80),
        botUrl: sanitizeUrl(src.botUrl, { allowLocalHttp: false }) || 'https://t.me/SloppyHelper_bot',
        repoUrl: sanitizeUrl(src.repoUrl, { allowLocalHttp: false }) || 'https://github.com/sloppyvrush/SillyTavern-Themateka',
        // Адрес общих счётчиков лайков/скачиваний и API заявок (строго внешний https://). Пусто — сеть отключена.
        statsApiUrl: sanitizeHttpsUrl(src.statsApiUrl).replace(/\/+$/, ''),
        submitApiUrl: sanitizeHttpsUrl(src.submitApiUrl).replace(/\/+$/, ''),
        miniAppUrl: sanitizeHttpsUrl(src.miniAppUrl),
        siteSubmitUrl: sanitizeHttpsUrl(src.siteSubmitUrl),
        categories: Array.from(categoriesMap.values()),
        colors: Array.from(colorsMap.values()),
        authors,
        themes,
    };
}
