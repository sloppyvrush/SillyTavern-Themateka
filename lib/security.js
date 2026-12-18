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
                    rawVal += cssText[p + 1];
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
                    rawVal += cssText[p + 1];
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
        const isExternalNet = /^(?:https?:)?\/\//i.test(decodedVal);
        const isBadScheme = /^(?:javascript|vbscript|file|about)\s*:|^data\s*:\s*(?!image\/(?:png|jpeg|jpg|webp|gif|svg\+xml))/i.test(decodedVal);
        const hasDangerousSvg = /^data\s*:\s*image\/svg\+xml/i.test(decodedVal) && /<script|\bon[a-z]+\s*=|javascript:/i.test(decodeURIComponentSafe(decodedVal));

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
    const deobf = decodeCssObfuscation(css);

    // Если в деобфусцированном CSS есть следы обфусцированных директив/конструкций, которых не видно напрямую — работаем по деобфусцированной версии
    const hasObfuscatedThreat =
        (/@import/i.test(deobf) && !/@import/i.test(css)) ||
        (/\burl\s*\(/i.test(deobf) && (deobf.match(/\burl\s*\(/gi) || []).length > (css.match(/\burl\s*\(/gi) || []).length) ||
        (/(?:javascript|vbscript)\s*:|expression\s*\(|-moz-binding\s*:|behavior\s*:/i.test(deobf) &&
            !/(?:javascript|vbscript)\s*:|expression\s*\(|-moz-binding\s*:|behavior\s*:/i.test(css));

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

    if (/(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(css)) {
        warnings.push('Заблокированы опасные схемы javascript:/vbscript:/data:text/html.');
        css = css.replace(/(?:javascript|vbscript)\s*:/gi, 'blocked:');
        css = css.replace(/data\s*:\s*text\/html/gi, 'blocked:text/plain');
    }

    if (/expression\s*\(|-moz-binding\s*:|behavior\s*:/i.test(css)) {
        warnings.push('Удалены устаревшие исполняемые CSS-конструкции.');
        css = css.replace(/expression\s*\(/gi, 'noop(');
        css = css.replace(/-moz-binding\s*:/gi, '--blocked-binding:');
        css = css.replace(/behavior\s*:/gi, '--blocked-behavior:');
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
        const colors = Array.isArray(t.colors)
            ? t.colors.map(c => String(c).trim()).filter(c => ALLOWED_COLORS.has(c))
            : [];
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
        const features = {
            animated: Boolean(rawFeat.animated),
            minimalism: Boolean(rawFeat.minimalism || styles.includes('minimalism')),
            hasSplash: Boolean(rawFeat.hasSplash),
            hasMobile: rawFeat.hasMobile !== false,
        };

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
        const files = {
            themeJson: resolveAssetUrl(rawFiles.themeJson, baseDirUrl, urlOptions),
            previewDesktop: resolveAssetUrl(rawFiles.previewDesktop, baseDirUrl, urlOptions),
            previewMobile: resolveAssetUrl(rawFiles.previewMobile, baseDirUrl, urlOptions),
            wallpaperDesktop: resolveAssetUrl(rawFiles.wallpaperDesktop, baseDirUrl, urlOptions),
            wallpaperMobile: resolveAssetUrl(rawFiles.wallpaperMobile, baseDirUrl, urlOptions),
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
            styles,
            colors,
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
        // Адрес общих счётчиков лайков/скачиваний (бэкенд бота). Пусто — счётчики скрыты.
        statsApiUrl: sanitizeUrl(src.statsApiUrl, { allowLocalHttp: Boolean(urlOptions?.allowLocalHttp) }) || '',
        categories: Array.from(categoriesMap.values()),
        authors,
        themes,
    };
}
