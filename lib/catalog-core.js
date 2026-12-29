// Единое ядро фильтрации, группировки серий, конструктора пакетов и безопасного HTML-рендера витрины
// (используется одновременно и расширением SillyTavern, и автономной веб-витриной site/, и автотестами Node).

import {
    escapeHtml,
    sanitizeHexColor,
    sanitizeSlug,
    sanitizeUrl,
    sanitizeStThemeObject,
    normalizeCreatorUrl,
    isTelegramUrl,
    extractTelegramChannelTitle,
    isValidCategoryId,
    formatCategoryFallbackLabel,
    ALLOWED_COLORS,
    DEFAULT_CATEGORIES,
    sanitizeMediaUrl,
    detectPreviewMediaType,
    normalizeCustomColor,
    PREVIEW_KINDS,
} from './security.js';
import { SKETCH_DIARY_ICONS, renderSketchDiaryIconHtml } from './local-themes.js';
import {
    icoPlaneSvg,
    icoArrowUpRightSvg,
    icoDownloadSvg,
    icoHeartSvg,
    icoSearchSpiralSvg,
    icoPlusSketchSvg,
    icoBookmarkPinSvg,
    icoSparkleAnimSvg,
    icoMoonCalmSvg,
    icoMinimalSheetSvg,
    icoBrushDetailSvg,
    icoDesktopSvg,
    icoMobileSvg,
    icoDevicesBothSvg,
    icoSplashPlaySvg,
    icoWallpaperFrameSvg,
    icoFolderSvg,
    icoRefreshSvg,
    icoEditPenSvg,
    icoSketchCloseSvg,
    icoSketchSettingsSvg,
} from './ui-icons.js';

export const COLOR_FILTERS = [
    { id: 'all', label: 'Все', swatch: 'conic-gradient(from 45deg, #e05252, #e59b3e, #49a86a, #4d8fd6, #9d68e0, #eb5e91, #e05252)' },
    { id: 'red', label: 'Красный', swatch: '#cf3e3e' },
    { id: 'amber', label: 'Янтарный', swatch: '#df943a' },
    { id: 'blue', label: 'Голубой', swatch: '#4b8fd2' },
    { id: 'purple', label: 'Фиолетовый', swatch: '#9c64df' },
    { id: 'green', label: 'Зелёный', swatch: '#3ba66b' },
    { id: 'dark', label: 'Тёмный', swatch: '#1d2028' },
    { id: 'light', label: 'Светлый', swatch: '#f3ece0' },
    { id: 'multicolor', label: 'Разноцветный', swatch: 'linear-gradient(135deg, #cf3e3e 0%, #df943a 35%, #3ba66b 68%, #4b8fd2 100%)' },
];

export const STYLE_FILTERS = [
    { id: 'all', label: 'Все стили' },
    ...DEFAULT_CATEGORIES,
];

export const STYLE_LABELS = Object.fromEntries(STYLE_FILTERS.map(s => [s.id, s.label]));
export const COLOR_LABELS = Object.fromEntries(COLOR_FILTERS.map(c => [c.id, c.label]));

export const SORT_OPTIONS = [
    { id: 'newest', label: 'сначала новые' },
    { id: 'popular', label: 'популярные' },
    { id: 'title', label: 'от А до Я' },
];

/**
 * Приклеивает к темам общие счётчики лайков и скачиваний (ответ GET /api/stats).
 * Значения приводятся к неотрицательным целым; лишние ключи игнорируются.
 * @param {any[]} themes
 * @param {Record<string, {likes?: number, downloads?: number}>} statsMap
 * @param {Iterable<string>} [likedIds]
 */
export function applyThemeStats(themes, statsMap, likedIds = []) {
    const liked = new Set(likedIds);
    const toCount = v => {
        const n = Math.floor(Number(v));
        return Number.isFinite(n) && n > 0 ? Math.min(n, 1e9) : 0;
    };
    for (const t of Array.isArray(themes) ? themes : []) {
        const src = statsMap && Object.prototype.hasOwnProperty.call(statsMap, t.id) ? statsMap[t.id] : null;
        t.stats = { likes: toCount(src?.likes), downloads: toCount(src?.downloads), liked: liked.has(t.id) };
    }
    return themes;
}

/** Короткая запись числа: 1234 → «1,2k». */
export function formatCount(n) {
    const v = Number(n) || 0;
    if (v < 1000) return String(v);
    if (v < 1e6) return `${(v / 1000).toFixed(v < 10000 ? 1 : 0).replace('.', ',')}k`;
    return `${(v / 1e6).toFixed(1).replace('.', ',')}M`;
}

/**
 * Валидирует URL эндпоинта статистики строго через new URL(base) с проверкой u.protocol === 'https:'
 * (никаких http://, localhost или локальных сетей) и учитывает настройку statsEnabled.
 * @param {unknown} rawBaseUrl
 * @param {string} [suffix]
 * @param {boolean} [statsEnabled]
 * @returns {string}
 */
export function buildSafeStatsEndpoint(rawBaseUrl, suffix = '', statsEnabled = true) {
    if (statsEnabled === false) return '';
    const base = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
    if (!base) return '';
    try {
        const u = new URL(base);
        if (u.protocol !== 'https:' || u.username || u.password) return '';
        return `${u.href.replace(/\/+$/, '')}${suffix}`;
    } catch {
        return '';
    }
}

/**
 * Объединяет базовые 12 категорий стилей с любыми новыми категориями из catalog.categories[]
 * и незнакомыми валидными theme.styles[], чтобы одобренные в боте категории сразу появлялись фильтрами.
 * @param {any} [catalog]
 */
export function resolveCatalogCategories(catalog) {
    const map = new Map();
    for (const base of DEFAULT_CATEGORIES) {
        map.set(base.id, { id: base.id, label: base.label });
    }
    if (Array.isArray(catalog?.categories)) {
        for (const c of catalog.categories) {
            if (!c || typeof c !== 'object') continue;
            const cid = typeof c.id === 'string' ? c.id.trim().toLowerCase() : '';
            const clabel = String(c.label || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 48);
            if (isValidCategoryId(cid) && clabel) {
                map.set(cid, { id: cid, label: clabel });
            }
        }
    }
    if (Array.isArray(catalog?.themes)) {
        for (const t of catalog.themes) {
            if (!Array.isArray(t?.styles)) continue;
            for (const rawStyle of t.styles) {
                const sid = typeof rawStyle === 'string' ? rawStyle.trim().toLowerCase() : '';
                if (isValidCategoryId(sid) && !map.has(sid)) {
                    map.set(sid, { id: sid, label: formatCategoryFallbackLabel(sid) });
                }
            }
        }
    }
    const categories = Array.from(map.values());
    const styleFilters = [{ id: 'all', label: 'Все стили' }, ...categories];
    const styleLabels = Object.fromEntries(styleFilters.map(s => [s.id, s.label]));
    return { categories, styleFilters, styleLabels };
}

/**
 * Объединяет базовые цвета фильтра с одобренными своими цветами из catalog.colors[]
 * (и цветами с id из theme.customColors[]), чтобы новые кружки появлялись в фильтре без обновления кода.
 * @param {any} [catalog]
 */
export function resolveCatalogColors(catalog) {
    const map = new Map(COLOR_FILTERS.map(c => [c.id, { ...c }]));
    const customColors = [];
    const addCustom = raw => {
        const c = normalizeCustomColor(raw);
        if (!c || !c.id || map.has(c.id) || customColors.length >= 48) return;
        const entry = { id: c.id, label: c.label, swatch: c.hex, hex: c.hex, isCustom: true };
        map.set(c.id, entry);
        customColors.push(entry);
    };
    if (Array.isArray(catalog?.colors)) catalog.colors.forEach(addCustom);
    if (Array.isArray(catalog?.themes)) {
        for (const t of catalog.themes) {
            if (Array.isArray(t?.customColors)) t.customColors.forEach(addCustom);
        }
    }
    const colorFilters = Array.from(map.values());
    const colorLabels = Object.fromEntries(colorFilters.map(c => [c.id, c.label]));
    return { colorFilters, colorLabels, customColors };
}

export const PREVIEW_KIND_LABELS = { desktop: 'ПК', mobile: 'Телефон', other: 'Доп. превью', splash: 'Заставка' };
const MEDIA_URL_OPTS = { allowLocalHttp: true, allowDataImage: true };

/**
 * Возвращает безопасный список медиа темы: превью (ПК / телефон / доп.) и отдельно заставку.
 * Понимает и новый files.previews[], и старые files.previewDesktop / files.previewMobile / files.splash.
 * @param {any} theme
 */
export function getThemeMedia(theme) {
    const files = theme?.files && typeof theme.files === 'object' ? theme.files : {};
    const out = [];
    const seen = new Set();
    const push = (rawKind, rawType, rawSrc, rawPoster = '', rawLabel = '', atStart = false) => {
        const type = detectPreviewMediaType(rawType, rawSrc);
        const src = sanitizeMediaUrl(rawSrc || '', type, MEDIA_URL_OPTS);
        if (!src || seen.has(src)) return;
        seen.add(src);
        const item = {
            kind: PREVIEW_KINDS.includes(rawKind) ? rawKind : 'other',
            type,
            src,
            poster: type === 'video' ? sanitizeMediaUrl(rawPoster || '', 'image', MEDIA_URL_OPTS) : '',
            label: String(rawLabel || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 40),
        };
        if (atStart) out.unshift(item);
        else out.push(item);
    };
    if (Array.isArray(files.previews)) {
        for (const p of files.previews.slice(0, 16)) {
            if (p && typeof p === 'object') push(p.kind, p.type, p.src, p.poster, p.label);
        }
    }
    const legacyMobile = sanitizeMediaUrl(files.previewMobile || '', 'image', MEDIA_URL_OPTS);
    const legacyDesktop = sanitizeMediaUrl(files.previewDesktop || '', 'image', MEDIA_URL_OPTS);
    if (legacyMobile && !seen.has(legacyMobile)) push('mobile', 'image', legacyMobile, '', '', true);
    if (legacyDesktop && !seen.has(legacyDesktop)) push('desktop', 'image', legacyDesktop, '', '', true);
    if (files.splash && !out.some(p => p.kind === 'splash')) {
        if (typeof files.splash === 'string') push('splash', '', files.splash);
        else if (typeof files.splash === 'object') push('splash', files.splash.type, files.splash.src, files.splash.poster, files.splash.label);
    }
    const splash = out.find(p => p.kind === 'splash') || null;
    const previews = out.filter(p => p.kind !== 'splash');
    return { previews, splash, all: splash ? [...previews, splash] : previews };
}

/**
 * Картинка карточки для кадра ПК / телефон (с откатом на первое подходящее превью из files.previews[]).
 * @param {any} theme
 * @param {'desktop' | 'mobile'} frame
 * @param {ReturnType<typeof getThemeMedia>} [media]
 */
export function pickThemeFramePreview(theme, frame, media = getThemeMedia(theme)) {
    const images = media.previews.filter(p => p.type === 'image');
    if (frame === 'mobile') {
        return images.find(p => p.kind === 'mobile')?.src || '';
    }
    return images.find(p => p.kind === 'desktop')?.src || images.find(p => p.kind === 'other')?.src || images[0]?.src || '';
}

/**
 * Безопасный HTML одного медиа превью. Картинки — `loading="lazy"`, видео — без автозагрузки:
 * `<video muted loop playsinline controls preload="metadata">` и только mp4/webm.
 * @param {{ type: 'image' | 'video', src: string, poster?: string, kind?: string } | null} item
 * @param {string} alt
 * @param {{ className?: string }} [opts]
 */
export function renderPreviewMediaHtml(item, alt, opts = {}) {
    if (!item) return '';
    const cls = opts.className ? ` class="${escapeHtml(opts.className)}"` : '';
    if (item.type === 'video') {
        const src = sanitizeMediaUrl(item.src || '', 'video', MEDIA_URL_OPTS);
        if (!src) return '';
        const poster = sanitizeMediaUrl(item.poster || '', 'image', MEDIA_URL_OPTS);
        const mime = /\.webm(?:[?#]|$)/i.test(src) ? 'video/webm' : 'video/mp4';
        return `<video${cls} muted loop playsinline controls preload="metadata" referrerpolicy="no-referrer"${poster ? ` poster="${escapeHtml(poster)}"` : ''} aria-label="${escapeHtml(alt)}"><source src="${escapeHtml(src)}" type="${mime}" /></video>`;
    }
    const src = sanitizeMediaUrl(item.src || '', 'image', MEDIA_URL_OPTS);
    if (!src) return '';
    return `<img${cls} src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable="false" />`;
}

/**
 * Палитра темы + её свои цвета (customColors) для показа кружками / hex-чипами.
 * @param {any} theme
 */
export function getThemePaletteEntries(theme) {
    const out = [];
    const seen = new Set();
    for (const hex of Array.isArray(theme?.palette) ? theme.palette.slice(0, 6) : []) {
        const c = sanitizeHexColor(hex, '');
        if (!c) continue;
        seen.add(c.toLowerCase());
        out.push({ hex: c, label: c, isCustom: false });
    }
    for (const raw of Array.isArray(theme?.customColors) ? theme.customColors.slice(0, 8) : []) {
        const c = normalizeCustomColor(raw);
        if (!c || seen.has(c.hex.toLowerCase())) continue;
        seen.add(c.hex.toLowerCase());
        out.push({ hex: c.hex, label: c.label, isCustom: true });
    }
    return out;
}

/**
 * Рендерит безопасную кнопку-ссылку на ТГ-канал или внешний канал автора со скетч-иконками.
 * @param {unknown} rawUrl
 * @param {unknown} [channelTitle]
 * @returns {string}
 */
export function renderCreatorChannelLinkHtml(rawUrl, channelTitle = '') {
    const safeUrl = normalizeCreatorUrl(rawUrl);
    if (!safeUrl) return '';
    const isTg = isTelegramUrl(safeUrl);
    const chTitle = extractTelegramChannelTitle(safeUrl, channelTitle);
    const label = isTg ? 'ТГК' : 'Канал';
    const titleText = isTg
        ? (chTitle ? `Открыть Telegram-канал @${chTitle.replace(/^@/, '')}` : 'Открыть Telegram-канал автора')
        : 'Открыть канал автора';
    return `<a class="sttg-tgk-link site-tgk-btn" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-sttg-external-link="1" title="${escapeHtml(titleText)}">${icoPlaneSvg()}<span>${label}</span>${icoArrowUpRightSvg()}</a>`;
}

/**
 * Нормализует поля имени, @ника и ссылки на ТГ-канал креатора из черновика конструктора.
 * @param {Record<string, any>} [draft]
 */
export function deriveCreatorAuthorFields(draft = {}) {
    const rawName = String(draft?.authorName || '').trim();
    const rawHandle = String(draft?.authorHandle || '').trim();
    const safeUrl = normalizeCreatorUrl(draft?.authorUrl || '');
    const channelTitle = extractTelegramChannelTitle(safeUrl, draft?.authorChannelTitle || '');

    let name = '';
    let handle = '';

    if (rawName && rawHandle) {
        name = rawName.replace(/^@/, '').trim() || rawName;
        handle = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
    } else {
        const combined = rawName || rawHandle;
        if (!combined) {
            name = channelTitle || 'Автор';
            handle = channelTitle ? `@${channelTitle.replace(/^@/, '')}` : '@creator';
        } else if (combined.startsWith('@')) {
            handle = combined;
            name = combined.slice(1).trim() || 'Автор';
        } else {
            name = combined;
            const cleanForHandle = combined.replace(/\s+/g, '_').replace(/^@+/, '');
            handle = `@${cleanForHandle || 'creator'}`;
        }
    }

    return {
        name: name.slice(0, 64) || 'Автор',
        handle: handle.slice(0, 48) || '@creator',
        url: safeUrl,
        channelTitle,
    };
}

/**
 * Сравнивает семантические версии вида "1.0.0" и "1.1.0".
 * Возвращает > 0, если a новее b.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareVersions(a, b) {
    const pa = String(a || '0.0.0').split(/[.-]/).map(n => parseInt(n, 10) || 0);
    const pb = String(b || '0.0.0').split(/[.-]/).map(n => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < len; i++) {
        const da = pa[i] || 0;
        const db = pb[i] || 0;
        if (da !== db) return da - db;
    }
    return 0;
}

/**
 * Форматирует размер файла темы в КБ или МБ.
 * @param {number} bytes
 * @returns {string}
 */
export function formatByteSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '—';
    if (n >= 1048576) return `${(n / 1048576).toFixed(2)} МБ`;
    if (n >= 1024) return `${Math.max(1, Math.round(n / 1024))} КБ`;
    return `${n} Б`;
}

export function getThemeWallpapers(theme) {
    const files = theme?.files && typeof theme.files === 'object' ? theme.files : {};
    const out = [];
    const seen = new Set();
    const push = (raw, fallbackDevice = 'any', fallbackLabel = '', fallbackName = '') => {
        if (!raw) return;
        const obj = typeof raw === 'string' ? { src: raw } : (typeof raw === 'object' ? raw : null);
        if (!obj) return;
        const src = sanitizeMediaUrl(obj.src || '', 'image', MEDIA_URL_OPTS);
        if (!src || seen.has(src)) return;
        seen.add(src);
        const device = ['desktop', 'mobile', 'any'].includes(obj.device) ? obj.device : fallbackDevice;
        const label = String(obj.label || fallbackLabel || (device === 'mobile' ? 'Для телефона' : device === 'desktop' ? 'Для ПК' : 'Обои')).trim().slice(0, 64);
        const filename = String(obj.filename || fallbackName || `${theme.slug || 'theme'}-bg-${out.length + 1}.jpg`).replace(/[<>:"/\\|?*]/g, '').trim();
        out.push({ id: obj.id || `${theme.id || 't'}-wp-${out.length + 1}`, label, src, device, filename });
    };
    if (Array.isArray(files.wallpapers)) {
        for (const w of files.wallpapers) push(w, 'any');
    }
    if (files.wallpaperDesktop) {
        push(files.wallpaperDesktop, 'desktop', 'Для ПК', theme.capabilities?.pairedWallpapers?.desktopName || `${theme.slug || 'theme'}-desktop.jpg`);
    }
    if (files.wallpaperMobile) {
        push(files.wallpaperMobile, 'mobile', 'Для телефона', theme.capabilities?.pairedWallpapers?.mobileName || `${theme.slug || 'theme'}-mobile.jpg`);
    }
    return out;
}

export function getThemePlatform(theme) {
    const p = theme?.features?.platform;
    if (p === 'desktop' || p === 'mobile' || p === 'both') return p;
    return theme?.features?.hasMobile === false ? 'desktop' : 'both';
}

export function getThemePlatformLabel(platform) {
    if (platform === 'desktop') return 'Только ПК';
    if (platform === 'mobile') return 'Только телефон';
    return 'ПК + телефон';
}

export function isThemeMinimal(theme) {
    return Boolean(theme?.features?.designStyle === 'minimal' || theme?.features?.minimalism);
}

/**
 * Создаёт дефолтный объект фильтров витрины.
 */
export function createDefaultFilters() {
    return {
        query: '',
        color: 'all',
        style: 'all',
        animMode: 'all', // 'all' | 'animated' | 'static'
        designMode: 'all', // 'all' | 'minimal' | 'detailed'
        platformMode: 'all', // 'all' | 'desktop' | 'mobile' | 'both'
        onlySplash: false,
        onlyMobile: false,
        authorId: 'all',
        sortBy: 'newest',
        expandSeries: false,
    };
}

/**
 * Фильтрует и сортирует плоский массив тем из catalog.json.
 * @param {any[]} themes
 * @param {ReturnType<typeof createDefaultFilters>} filters
 * @param {{ onlyNew?: boolean, seenIds?: Set<string>, styleLabels?: Record<string, string> }} [extra]
 * @returns {any[]}
 */
export function filterAndSortThemes(themes, filters, extra = {}) {
    const list = Array.isArray(themes) ? themes : [];
    const q = String(filters?.query || '').trim().toLowerCase();
    const color = filters?.color || 'all';
    const style = filters?.style || 'all';
    const animMode = filters?.animMode || 'all';
    const designMode = filters?.designMode || 'all';
    const platformMode = filters?.platformMode || 'all';
    const authorId = filters?.authorId || 'all';
    const onlySplash = Boolean(filters?.onlySplash);
    const onlyMobile = Boolean(filters?.onlyMobile);
    const onlyNew = Boolean(extra.onlyNew);
    const labelsMap = extra.styleLabels || STYLE_LABELS;

    const filtered = list.filter(t => {
        if (onlyNew && !t.isNew) return false;
        if (authorId !== 'all' && t.author?.id !== authorId) return false;
        if (color !== 'all' && !(Array.isArray(t.colors) && t.colors.includes(color))) return false;
        if (style !== 'all' && !(Array.isArray(t.styles) && t.styles.includes(style))) return false;
        if (animMode === 'animated' && !t.features?.animated) return false;
        if (animMode === 'static' && t.features?.animated) return false;
        if (designMode === 'minimal' && !isThemeMinimal(t)) return false;
        if (designMode === 'detailed' && isThemeMinimal(t)) return false;
        if (platformMode !== 'all') {
            const tp = getThemePlatform(t);
            if (tp !== platformMode) return false;
        }
        if (onlySplash && !t.features?.hasSplash) return false;
        if (onlyMobile && !t.features?.hasMobile) return false;

        if (q) {
            const hay = [
                t.title,
                t.stThemeName,
                t.description,
                t.author?.name,
                t.author?.handle,
                t.author?.channelTitle,
                t.collection,
                t.series?.title,
                t.series?.variantLabel,
                ...(Array.isArray(t.tags) ? t.tags : []),
                ...(Array.isArray(t.styles) ? t.styles.map(s => labelsMap[s] || STYLE_LABELS[s] || s) : []),
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const rawSort = filters?.sortBy || 'newest';
    const sortBy = ['newest', 'popular', 'title'].includes(rawSort) ? rawSort : 'newest';
    return filtered.sort((a, b) => {
        if (sortBy === 'title') {
            const cmp = String(a.title || '').localeCompare(String(b.title || ''), 'ru');
            if (cmp !== 0) return cmp;
        }
        if (sortBy === 'popular') {
            const scoreA = (Number(a.stats?.downloads) || 0) * 2 + (Number(a.stats?.likes) || 0);
            const scoreB = (Number(b.stats?.downloads) || 0) * 2 + (Number(b.stats?.likes) || 0);
            if (scoreB !== scoreA) return scoreB - scoreA;
        }
        const da = Date.parse(a.publishedAt || '') || 0;
        const db = Date.parse(b.publishedAt || '') || 0;
        // newest по умолчанию (устаревшие loved/series/author/oldest сводятся к newest)
        if (db !== da) return db - da;
        return (a.series?.order || 0) - (b.series?.order || 0);
    });
}

/**
 * Группирует отфильтрованные темы по series.id в умные карточки с цветовыми точками-переключателями
 * (или оставляет развёрнутыми по отдельности, если включён expandSeries).
 *
 * @param {any[]} filteredThemes
 * @param {{
 *   allCatalogThemes?: any[],
 *   expandSeries?: boolean,
 *   activeColor?: string,
 *   selectedVariantBySeries?: Record<string, string>,
 * }} [opts]
 */
export function groupThemesIntoCards(filteredThemes, opts = {}) {
    const expandSeries = Boolean(opts.expandSeries);
    const activeColor = opts.activeColor || 'all';
    const selectedMap = opts.selectedVariantBySeries || {};
    const allThemes = Array.isArray(opts.allCatalogThemes) ? opts.allCatalogThemes : filteredThemes;

    if (expandSeries) {
        return filteredThemes.map(theme => ({
            kind: 'single',
            cardKey: theme.id,
            seriesId: theme.series?.id || '',
            variants: [theme],
            activeTheme: theme,
        }));
    }

    const cards = [];
    const seenSeries = new Set();

    for (const theme of filteredThemes) {
        if (!theme.series || !theme.series.id) {
            cards.push({
                kind: 'single',
                cardKey: theme.id,
                seriesId: '',
                variants: [theme],
                activeTheme: theme,
            });
            continue;
        }

        const sid = theme.series.id;
        if (seenSeries.has(sid)) continue;
        seenSeries.add(sid);

        // Берём все варианты серии из полного каталога (отсортированные по order), чтобы все цветные точки серии были доступны на карточке
        const allSeriesVariants = allThemes
            .filter(x => x.series && x.series.id === sid)
            .sort((a, b) => (a.series?.order || 0) - (b.series?.order || 0));

        const matchingSeriesVariants = filteredThemes
            .filter(x => x.series && x.series.id === sid)
            .sort((a, b) => (a.series?.order || 0) - (b.series?.order || 0));

        const variants = allSeriesVariants.length > 0 ? allSeriesVariants : matchingSeriesVariants;

        // Выбор активного варианта на карточке:
        // 1) если включён фильтр по конкретному цвету (например, «Голубой») — показываем вариант этого цвета, если ручной выбор не совпадает
        // 2) иначе если пользователь кликнул точку — берём её
        // 3) иначе первый подходящий вариант из отфильтрованных
        let chosen = null;
        const manualId = selectedMap[sid];
        if (manualId) {
            chosen = variants.find(v => v.id === manualId) || null;
        }
        if (activeColor !== 'all') {
            const colorMatch = matchingSeriesVariants.find(v => Array.isArray(v.colors) && v.colors.includes(activeColor));
            if (colorMatch && (!chosen || !(Array.isArray(chosen.colors) && chosen.colors.includes(activeColor)))) {
                chosen = colorMatch;
            }
        }
        if (!chosen) {
            chosen = matchingSeriesVariants[0] || variants[0];
        }

        cards.push({
            kind: variants.length > 1 ? 'series' : 'single',
            cardKey: `series:${sid}`,
            seriesId: sid,
            seriesTitle: theme.series.title,
            variants,
            activeTheme: chosen,
        });
    }

    return cards;
}

/**
 * Собирает экспортный JSON-пакет `theme-pack.json` для отправки в Telegram-бота модерации (/submit).
 * Никаких технических галочек capabilities от сторонних авторов — capabilities всегда пустой объект {}.
 *
 * @param {{
 *   title: string,
 *   description: string,
 *   version?: string,
 *   authorName?: string,
 *   authorHandle?: string,
 *   authorUrl?: string,
 *   styles: string[],
 *   suggestedCategory?: string,
 *   colors: string[],
 *   palette?: string[],
 *   tags?: string[],
 *   animated: boolean,
 *   minimalism: boolean,
 *   stTheme: unknown,
 *   previewDesktopDataUrl?: string,
 *   previewMobileDataUrl?: string,
 *   wallpaperDesktop?: { name: string, dataUrl: string } | null,
 *   wallpaperMobile?: { name: string, dataUrl: string } | null,
 * }} draft
 */
export function buildCreatorThemePack(draft) {
    const title = String(draft.title || 'Моя тема').trim().slice(0, 96) || 'Моя тема';
    const slug = sanitizeSlug(draft.title, 'community-theme');
    const derivedAuthor = deriveCreatorAuthorFields(draft);

    const styles = [];
    if (Array.isArray(draft.styles)) {
        for (const rawS of draft.styles) {
            const sid = typeof rawS === 'string' ? rawS.trim().toLowerCase() : '';
            if (isValidCategoryId(sid) && !styles.includes(sid)) {
                styles.push(sid);
            }
        }
    }
    if (draft.minimalism && !styles.includes('minimalism')) {
        styles.unshift('minimalism');
    }
    const suggestedCategory = String(draft.suggestedCategory || '')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .trim()
        .slice(0, 40);
    const colors = (Array.isArray(draft.colors) ? draft.colors : []).filter(c => ALLOWED_COLORS.has(c));

    const { theme: cleanStTheme, warnings } = sanitizeStThemeObject(draft.stTheme || { name: title, custom_css: '' }, title);

    const rawPalette = Array.isArray(draft.palette) ? draft.palette : [];
    const palette = rawPalette.map(c => sanitizeHexColor(c, '')).filter(Boolean).slice(0, 5);
    while (palette.length < 5) {
        palette.push(['#191c24', '#2c3140', '#eb5e91', '#4d6f53', '#f3eee5'][palette.length]);
    }

    const tags = (Array.isArray(draft.tags) ? draft.tags : [])
        .map(t => String(t || '').trim().slice(0, 32))
        .filter(Boolean)
        .slice(0, 8);

    const previewDesktop = sanitizeUrl(draft.previewDesktopDataUrl || '', { allowDataImage: true });
    const previewMobile = sanitizeUrl(draft.previewMobileDataUrl || '', { allowDataImage: true });

    const wpDesktop =
        draft.wallpaperDesktop && draft.wallpaperDesktop.dataUrl
            ? {
                  name: String(draft.wallpaperDesktop.name || `${slug}-desktop.jpg`).replace(/[<>:"/\\|?*]/g, '').slice(0, 80),
                  dataUrl: sanitizeUrl(draft.wallpaperDesktop.dataUrl, { allowDataImage: true }),
              }
            : null;

    const wpMobile =
        draft.wallpaperMobile && draft.wallpaperMobile.dataUrl
            ? {
                  name: String(draft.wallpaperMobile.name || `${slug}-mobile.jpg`).replace(/[<>:"/\\|?*]/g, '').slice(0, 80),
                  dataUrl: sanitizeUrl(draft.wallpaperMobile.dataUrl, { allowDataImage: true }),
              }
            : null;

    return {
        warnings,
        pack: {
            packFormat: 'st-theme-gallery-pack/v1',
            exportedAt: new Date().toISOString(),
            meta: {
                title,
                slug,
                stThemeName: cleanStTheme.name,
                description: String(draft.description || '').trim().slice(0, 380),
                version: String(draft.version || '1.0.0').replace(/[^0-9a-zA-Z._+-]/g, '').slice(0, 20) || '1.0.0',
                author: {
                    name: derivedAuthor.name,
                    handle: derivedAuthor.handle,
                    url: derivedAuthor.url,
                    ...(derivedAuthor.channelTitle ? { channelTitle: derivedAuthor.channelTitle } : {}),
                },
                series: null,
                styles: styles.length ? styles : ['art'],
                suggestedCategory,
                colors: colors.length ? colors : ['dark'],
                palette,
                tags,
                features: {
                    animated: Boolean(draft.animated),
                    minimalism: Boolean(draft.minimalism || styles.includes('minimalism')),
                    hasSplash: false,
                    hasMobile: Boolean(previewMobile || wpMobile),
                },
                capabilities: {},
            },
            stTheme: cleanStTheme,
            previews: {
                desktop: previewDesktop,
                mobile: previewMobile,
            },
            wallpapers: {
                desktop: wpDesktop,
                mobile: wpMobile,
            },
        },
    };
}

// ---------------------------------------------------------------------------
// БЕЗОПАСНЫЙ HTML-РЕНДЕРИНГ КАРТОТЕКИ / ВИТРИНЫ (0 XSS, 100% escapeHtml)
// ---------------------------------------------------------------------------

/**
 * Рендерит SVG декоративной шапки для скина «Картотека · Bloom» (круглая чернильная печать + ризограф-горы).
 */
function renderBloomDecorHtml() {
    return `
    <div class="sttg-bloom-art" aria-hidden="true">
        <svg class="sttg-bloom-mountains" viewBox="0 0 360 110" fill="none">
            <circle cx="196" cy="24" r="14" fill="#eb5e91" fill-opacity="0.86" />
            <path d="M18 108 L98 36 L166 96 L214 50 L282 18 L348 92 L348 108 Z" fill="#4d6f53" fill-opacity="0.14" />
            <path d="M18 108 L98 36 L166 96 M144 78 L214 50 L256 88 M198 62 L282 18 L348 92" stroke="#3f6246" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M98 36 L88 108 M98 36 L112 108 M282 18 L266 108 M282 18 L298 108 M214 50 L208 108" stroke="#3f6246" stroke-width="1" stroke-dasharray="2 3" opacity="0.65" />
        </svg>
        <svg class="sttg-bloom-stamp" viewBox="0 0 108 108">
            <defs>
                <path id="sttgStampPath" d="M 54,54 m -39,0 a 39,39 0 1,1 78,0 a 39,39 0 1,1 -78,0" />
            </defs>
            <circle cx="54" cy="54" r="49" fill="none" stroke="currentColor" stroke-width="1.6" />
            <circle cx="54" cy="54" r="31" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="3 2" />
            <text font-size="7.4" font-family="'IBM Plex Mono', monospace" font-weight="600" letter-spacing="1.7" fill="currentColor">
                <textPath href="#sttgStampPath">THEMATEKA • ТЕМАТЕКА • SILLYTAVERN •</textPath>
            </text>
            <path d="M44 58 C44 48, 64 48, 64 58 C64 64, 44 64, 44 58 Z" fill="currentColor" opacity="0.88" />
            <path d="M48 55 L60 55" stroke="#f3eee5" stroke-width="1.6" stroke-linecap="round" />
        </svg>
    </div>`;
}

/**
 * Рендерит одну умную карточку темы (или серии с цветными точками) в сетке витрины.
 * @param {any} card
 * @param {{
 *   mode: 'st' | 'web',
 *   cardFrameMap: Record<string, 'desktop' | 'mobile'>,
 *   activeStThemeName: string,
 *   installedMap: Record<string, { version: string, stThemeName: string }>,
 *   seenIds: Set<string>,
 * }} state
 */
function pluralRecolorsRu(n) {
    const abs = Math.abs(Math.floor(Number(n) || 0));
    const mod100 = abs % 100;
    const mod10 = abs % 10;
    if (mod100 >= 11 && mod100 <= 14) return `${abs} перекрасов`;
    if (mod10 === 1) return `${abs} перекрас`;
    if (mod10 >= 2 && mod10 <= 4) return `${abs} перекраса`;
    return `${abs} перекрасов`;
}

export function renderThemeCardHtml(card, state, styleLabels = STYLE_LABELS, opts = {}) {
    const theme = card.activeTheme;
    const media = getThemeMedia(theme);
    const desktopPreview = pickThemeFramePreview(theme, 'desktop', media);
    const mobilePreview = pickThemeFramePreview(theme, 'mobile', media);
    const hasDualCarousel = Boolean(state.mode === 'st' && desktopPreview && mobilePreview && desktopPreview !== mobilePreview);
    const requestedFrame = state.cardFrameMap?.[card.cardKey] || (state.mode === 'st' ? state.globalPreviewFrame : '') || 'desktop';
    const frame = requestedFrame === 'mobile' && mobilePreview ? 'mobile' : 'desktop';
    const safePreview = frame === 'mobile' ? mobilePreview : desktopPreview;
    const previewsCount = media.previews.length;

    const accent = sanitizeHexColor(theme.series?.variantColor || theme.palette?.[2], '#eb5e91');
    const localThemeNames = Array.isArray(state.stThemeNamesList) ? state.stThemeNamesList : [];
    const inStList = state.mode === 'st' && localThemeNames.length > 0 ? localThemeNames.includes(theme.stThemeName) : true;
    const isActiveInSt = state.mode === 'st' && state.activeStThemeName && state.activeStThemeName === theme.stThemeName;
    const installedEntry = state.mode === 'st' && !inStList && !isActiveInSt ? null : state.installedMap?.[theme.id];
    const isInstalled = Boolean(isActiveInSt || installedEntry);
    const hasUpdate = Boolean(installedEntry && compareVersions(theme.version, installedEntry.version) > 0);
    const isUnreadNew = Boolean(theme.isNew && !state.seenIds.has(theme.id));

    const displayTitle = card.kind === 'series' ? (card.seriesTitle || theme.title) : theme.title;
    const isMin = isThemeMinimal(theme);
    const platform = getThemePlatform(theme);
    const platformLabel = getThemePlatformLabel(platform);

    const activeVariantLabel = String(theme.series?.variantLabel || '').trim();
    const hasMultiVariants = card.kind === 'series' && card.variants.length > 1;
    const collectionHtml = theme.collection
        ? `<div class="sttg-card-collection">${escapeHtml(theme.collection)}</div>`
        : '';

    const variantDotsHtml = hasMultiVariants
        ? card.variants
              .map(v => {
                  const dotColor = sanitizeHexColor(v.series?.variantColor || v.palette?.[2], '#c93b3b');
                  const isSel = v.id === theme.id;
                  return `<button type="button"
                      class="sttg-variant-dot${isSel ? ' is-selected' : ''}"
                      data-sttg-act="pick-variant"
                      data-series-id="${escapeHtml(card.seriesId)}"
                      data-theme-id="${escapeHtml(v.id)}"
                      title="${escapeHtml(v.series?.variantLabel || v.title)}"
                      aria-label="Вариант ${escapeHtml(v.series?.variantLabel || v.title)}"
                      aria-pressed="${isSel ? 'true' : 'false'}"
                      style="--dot-color: ${dotColor};"><span class="sttg-variant-swatch" aria-hidden="true"></span></button>`;
              })
              .join('')
        : '';

    const variantsBarHtml = hasMultiVariants
        ? `<div class="sttg-variants-bar" role="group" aria-label="Расцветки серии">
            <span class="sttg-variants-label">${escapeHtml(pluralRecolorsRu(card.variants.length))}:</span>
            <div class="sttg-series-dots">${variantDotsHtml}</div>
            ${activeVariantLabel ? `<span class="sttg-variants-active">${escapeHtml(activeVariantLabel)}</span>` : ''}
        </div>`
        : '';

    const paletteEntries = getThemePaletteEntries(theme);
    const paletteDotsHtml = [...paletteEntries.filter(e => !e.isCustom).slice(0, 5), ...paletteEntries.filter(e => e.isCustom).slice(0, 3)]
        .map(e => {
            const c = sanitizeHexColor(e.hex, '#444444');
            const tip = e.isCustom ? `${e.label} · ${c}` : c;
            return `<span class="sttg-pal-dot${e.isCustom ? ' is-custom' : ''}" title="${escapeHtml(tip)}" style="background:${c};"></span>`;
        })
        .join('');

    const themeWps = getThemeWallpapers(theme);
    const hasWps = themeWps.length > 0;
    let primaryBtnHtml = '';
    let secondaryBtnsHtml = '';
    let secondaryBtnsCount = 0;
    if (state.mode === 'web') {
        const safeJsonHref = sanitizeUrl(theme.files?.themeJson || '', { allowLocalHttp: true });
        primaryBtnHtml = safeJsonHref
            ? `<a class="sttg-btn sttg-btn-primary" href="${escapeHtml(safeJsonHref)}" download="${escapeHtml(theme.stThemeName || theme.slug)}.json">Скачать JSON</a>`
            : `<button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}">Открыть</button>`;
        if (hasWps) {
            secondaryBtnsHtml = `<button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-compact sttg-card-wp-btn" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}" data-detail-focus="wallpapers" title="Посмотреть и скачать обои этой темы отдельно (${themeWps.length} вар.)">${icoWallpaperFrameSvg()}<span>${themeWps.length > 1 ? `Обои темы (${themeWps.length})` : 'Обои темы'}</span></button>`;
            secondaryBtnsCount = 1;
        }
    } else {
        if (isActiveInSt && !hasUpdate) {
            primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-active" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(theme.id)}">✓ Тема активна</button>`;
        } else if (hasUpdate) {
            primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-update" data-sttg-act="update-theme" data-theme-id="${escapeHtml(theme.id)}">Обновить v${escapeHtml(theme.version)}</button>`;
        } else if (hasWps) {
            primaryBtnHtml = `<button type="button" class="sttg-btn ${isInstalled ? 'sttg-btn-secondary-strong' : 'sttg-btn-primary'}" data-sttg-act="apply-theme-with-wp" data-theme-id="${escapeHtml(theme.id)}">${isInstalled ? 'Применить с обоями' : 'Установить с обоями'}</button>`;
        } else if (isInstalled) {
            primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-secondary-strong" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(theme.id)}">Применить</button>`;
        } else {
            primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}">Установить</button>`;
        }
        if (hasWps) {
            const noWpBtn = !isActiveInSt
                ? `<button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-compact" data-sttg-act="install-theme-no-wp" data-theme-id="${escapeHtml(theme.id)}" title="Установить или применить тему, не меняя текущие обои">Только тему</button>`
                : '';
            const wpViewBtn = `<button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-compact sttg-card-wp-btn" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}" data-detail-focus="wallpapers" title="Посмотреть и скачать обои этой темы отдельно (${themeWps.length} вар.)">${icoWallpaperFrameSvg()}<span>${themeWps.length > 1 ? `Обои темы (${themeWps.length})` : 'Обои темы'}</span></button>`;
            secondaryBtnsHtml = `${noWpBtn}${wpViewBtn}`;
            secondaryBtnsCount = (noWpBtn ? 1 : 0) + 1;
        }
    }

    const badges = [];
    if (isUnreadNew) {
        badges.push('<span class="sttg-badge sttg-badge-new">● NEW</span>');
    }
    if (media.splash) {
        badges.push(`<button type="button" class="sttg-badge sttg-badge-splash sttg-badge-btn" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}" data-detail-tab="splash" title="Посмотреть заставку${media.splash.type === 'video' ? ' (видео)' : ''}">Заставка ▶</button>`);
    } else if (theme.features?.animated) {
        badges.push(`<span class="sttg-badge sttg-badge-anim">${icoSparkleAnimSvg()}<span>анимации</span></span>`);
    } else if (theme.features?.hasSplash) {
        badges.push(`<span class="sttg-badge sttg-badge-splash">${icoSplashPlaySvg()}<span>заставка</span></span>`);
    }

    const featurePillsHtml = [
        `<span class="sttg-pill-tag">${isMin ? 'Минималистичная' : 'Детализированная'}</span>`,
        `<span class="sttg-pill-tag">${escapeHtml(platformLabel)}</span>`,
    ].join('');
    const authorTgkHtml = renderCreatorChannelLinkHtml(theme.author?.url, theme.author?.channelTitle);
    const showStats = state?.settings?.statsEnabled !== false;
    const stats = theme?.stats || { likes: 0, downloads: 0, liked: false };
    const statsBlockHtml = showStats
        ? `<div class="sttg-stats-inline">
                <button type="button" class="sttg-like-btn${stats.liked ? ' is-liked' : ''}" data-sttg-act="like" data-theme-id="${escapeHtml(theme.id)}" aria-pressed="${stats.liked ? 'true' : 'false'}" title="${stats.liked ? 'Убрать лайк' : 'Нравится'}">
                    <span class="sttg-like-ico" aria-hidden="true">${icoHeartSvg(Boolean(stats.liked))}</span>
                    <span class="sttg-like-num">${escapeHtml(formatCount(stats.likes))}</span>
                </button>
                <span class="sttg-dl-count" title="Скачиваний">
                    <span class="sttg-dl-ico" aria-hidden="true">${icoDownloadSvg()}</span>
                    <span>${escapeHtml(formatCount(stats.downloads))}</span>
                </span>
            </div>`
        : '';

    const loadingAttr = opts?.eager ? 'eager' : 'lazy';
    const mediaInnerHtml = hasDualCarousel
        ? `<div class="sttg-card-carousel" data-card-carousel="${escapeHtml(card.cardKey)}" role="region" aria-label="Превью темы: ПК и Телефон">
                <div class="sttg-card-slide is-desktop-slide" data-slide-frame="desktop">
                    <div class="sttg-card-media-click" data-sttg-act="zoom-image" data-theme-id="${escapeHtml(theme.id)}" data-frame="desktop" data-media-src="${escapeHtml(desktopPreview)}" role="button" tabindex="0" aria-label="Открыть ПК-превью «${escapeHtml(theme.title)}» на весь экран" title="Открыть на весь экран">
                        <img class="sttg-card-img" src="${escapeHtml(desktopPreview)}" alt="${escapeHtml(theme.title)}" loading="${loadingAttr}" decoding="async" draggable="false" referrerpolicy="no-referrer" />
                    </div>
                </div>
                <div class="sttg-card-slide is-mobile-slide" data-slide-frame="mobile">
                    <img class="sttg-card-mob-blur" src="${escapeHtml(mobilePreview)}" alt="" aria-hidden="true" loading="${loadingAttr}" decoding="async" draggable="false" referrerpolicy="no-referrer" />
                    <div class="sttg-card-media-click" data-sttg-act="zoom-image" data-theme-id="${escapeHtml(theme.id)}" data-frame="mobile" data-media-src="${escapeHtml(mobilePreview)}" role="button" tabindex="0" aria-label="Открыть мобильное превью «${escapeHtml(theme.title)}» на весь экран" title="Открыть на весь экран">
                        <div class="sttg-card-phone-bezel">
                            <img class="sttg-card-img" src="${escapeHtml(mobilePreview)}" alt="${escapeHtml(theme.title)} — Моб" loading="${loadingAttr}" decoding="async" draggable="false" referrerpolicy="no-referrer" />
                        </div>
                    </div>
                </div>
            </div>`
        : `${frame === 'mobile' && safePreview ? `<img class="sttg-card-mob-blur" src="${escapeHtml(safePreview)}" alt="" aria-hidden="true" loading="${loadingAttr}" referrerpolicy="no-referrer" />` : ''}
                <div class="sttg-card-media-click" data-sttg-act="zoom-image" data-theme-id="${escapeHtml(theme.id)}" data-frame="${frame === 'mobile' ? 'mobile' : 'desktop'}" role="button" tabindex="0" aria-label="Открыть превью «${escapeHtml(theme.title)}» на весь экран" title="Открыть на весь экран">
                    ${
                        safePreview
                            ? `<img class="sttg-card-img" src="${escapeHtml(safePreview)}" alt="${escapeHtml(theme.title)}" loading="${loadingAttr}" referrerpolicy="no-referrer" />`
                            : `<div class="sttg-card-img-placeholder"><span>${escapeHtml(theme.title)}</span></div>`
                    }
                </div>`;

    return `
    <article class="sttg-card${isActiveInSt ? ' is-active-theme' : ''}${card.kind === 'series' ? ' is-series-card' : ''}"
             data-card-key="${escapeHtml(card.cardKey)}"
             data-theme-id="${escapeHtml(theme.id)}"
             style="--sttg-card-accent: ${accent};">
        <div class="sttg-card-sheet" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}">
            <div class="sttg-card-media${hasDualCarousel ? ' has-carousel' : ''} ${frame === 'mobile' ? 'is-mobile-frame' : 'is-desktop-frame'}">
                ${mediaInnerHtml}
                <span class="sttg-zoom-hint" aria-hidden="true">⤢</span>
                <div class="sttg-card-badges-top">
                    ${badges.join('')}
                </div>
                ${previewsCount > 2 ? `<span class="sttg-media-count" title="Превью в карточке: ${previewsCount}">${icoWallpaperFrameSvg()}<span>${previewsCount}</span></span>` : ''}
                ${
                    mobilePreview
                        ? `<div class="sttg-frame-toggle" role="group" aria-label="Переключатель превью ПК и Телефон">
                            <button type="button" class="sttg-frame-btn${frame === 'desktop' ? ' is-on' : ''}" data-sttg-act="set-frame" data-card-key="${escapeHtml(card.cardKey)}" data-frame="desktop" aria-pressed="${frame === 'desktop' ? 'true' : 'false'}" title="Превью ПК">${icoDesktopSvg()}<span>ПК</span></button>
                            <button type="button" class="sttg-frame-btn${frame === 'mobile' ? ' is-on' : ''}" data-sttg-act="set-frame" data-card-key="${escapeHtml(card.cardKey)}" data-frame="mobile" aria-pressed="${frame === 'mobile' ? 'true' : 'false'}" title="Превью телефона">${icoMobileSvg()}<span>Моб</span></button>
                        </div>`
                        : ''
                }
            </div>

            <div class="sttg-card-body">
                ${collectionHtml}
                <div class="sttg-card-title-row">
                    <h3 class="sttg-card-title" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}">${escapeHtml(displayTitle)}</h3>
                    ${statsBlockHtml}
                </div>
                <div class="sttg-card-author-line">
                    <button type="button" class="sttg-author-chip" data-sttg-act="filter-author" data-author-id="${escapeHtml(theme.author.id)}" title="Показать все темы автора">
                        ${escapeHtml(theme.author.handle)}${theme.author.verified ? ' <span class="sttg-verified-star" aria-label="Проверенный автор">★</span>' : ''}
                    </button>
                    ${authorTgkHtml}
                </div>
                ${variantsBarHtml}
                <p class="sttg-card-desc">${escapeHtml(theme.description)}</p>
                <div class="sttg-card-meta-row">
                    <div class="sttg-card-meta-left">
                        <div class="sttg-palette-dots" aria-label="Палитра темы">${paletteDotsHtml}</div>
                        <span class="sttg-card-size">${escapeHtml(formatByteSize(theme.files?.sizeBytes || 0))}</span>
                    </div>
                    <div class="sttg-card-pills">
                        ${featurePillsHtml}
                    </div>
                </div>
                <div class="sttg-card-footer">
                    <div class="sttg-card-actions sttg-card-actions-bar">
                        ${primaryBtnHtml}
                    </div>
                    ${secondaryBtnsHtml ? `<div class="sttg-card-wp-row${secondaryBtnsCount === 1 ? ' is-single' : ''}">${secondaryBtnsHtml}</div>` : ''}
                </div>
            </div>
        </div>
    </article>`;
}

function pluralThemesRu(n) {
    const abs = Math.abs(Math.floor(Number(n) || 0));
    const mod100 = abs % 100;
    const mod10 = abs % 10;
    if (mod100 >= 11 && mod100 <= 14) return `${abs} тем`;
    if (mod10 === 1) return `${abs} тема`;
    if (mod10 >= 2 && mod10 <= 4) return `${abs} темы`;
    return `${abs} тем`;
}

function getAuthorMonogram(name) {
    const words = String(name || '')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length >= 2) {
        return `${words[0][0]}${words[1][0]}`.toUpperCase();
    }
    return (words[0]?.slice(0, 2) || 'А').toUpperCase();
}

/**
 * Рендерит вкладку «Авторы» (все авторы с темами в каталоге: превью последней темы, аватар/монограмма, подписка).
 */
export function renderAuthorsTabHtml(catalog, subscribedAuthorsSet) {
    const catalogAuthors = Array.isArray(catalog?.authors) ? catalog.authors : [];
    const themes = Array.isArray(catalog?.themes) ? catalog.themes : [];

    const authorMetaMap = new Map();
    for (const a of catalogAuthors) {
        if (a?.id) authorMetaMap.set(a.id, a);
    }
    const themesByAuthor = new Map();
    for (const t of themes) {
        const aid = t?.author?.id;
        if (!aid) continue;
        if (!themesByAuthor.has(aid)) themesByAuthor.set(aid, []);
        themesByAuthor.get(aid).push(t);
        if (!authorMetaMap.has(aid)) {
            authorMetaMap.set(aid, {
                id: aid,
                name: t.author?.name || aid,
                handle: t.author?.handle || `@${aid}`,
                verified: Boolean(t.author?.verified),
                isDemo: Boolean(t.isDemoCreator),
                role: '',
                bio: '',
                url: t.author?.url || '',
                channelTitle: t.author?.channelTitle || '',
                accentColor: t.palette?.[2] || '#eb5e91',
                avatar: t.author?.avatar || '',
            });
        }
    }

    const activeAuthors = [];
    for (const [aid, aThemes] of themesByAuthor.entries()) {
        if (!aThemes.length) continue;
        const meta = authorMetaMap.get(aid);
        if (meta) activeAuthors.push({ author: meta, authorThemes: aThemes });
    }

    return `
    <div class="sttg-section-intro">
        <div>
            <span class="sttg-eyebrow">Каталог креаторов</span>
            <h2 class="sttg-section-h2">Авторы тем</h2>
        </div>
        <p class="sttg-section-note">Нажми на превью последней темы или карточку автора, чтобы посмотреть работы креатора, или подпишись на новинки.</p>
    </div>
    <div class="sttg-authors-grid">
        ${activeAuthors
            .map(({ author: a, authorThemes }) => {
                const sorted = [...authorThemes].sort((x, y) => {
                    const dx = Date.parse(x.publishedAt || '') || 0;
                    const dy = Date.parse(y.publishedAt || '') || 0;
                    if (dy !== dx) return dy - dx;
                    return (x.series?.order || 0) - (y.series?.order || 0);
                });
                const latest = sorted[0];
                const latestPreview = pickThemeFramePreview(latest, 'desktop');
                const seriesSet = new Set(authorThemes.map(t => t.series?.id).filter(Boolean));
                const isSub = Boolean(subscribedAuthorsSet?.has?.(a.id));
                const accent = sanitizeHexColor(a.accentColor, '#eb5e91');
                const safeAvatar = a.avatar ? sanitizeMediaUrl(a.avatar, 'image', MEDIA_URL_OPTS) : '';
                const monogram = getAuthorMonogram(a.name);
                const authorTgkHtml = renderCreatorChannelLinkHtml(a.url, a.channelTitle);

                return `
                <article class="sttg-author-card" style="--sttg-card-accent: ${accent};">
                    <div class="sttg-card-sheet sttg-author-sheet">
                        <button type="button" class="sttg-author-latest-media" data-sttg-act="open-detail" data-theme-id="${escapeHtml(latest.id)}" aria-label="Открыть последнюю тему автора: ${escapeHtml(latest.title)}">
                            ${
                                latestPreview
                                    ? `<img src="${escapeHtml(latestPreview)}" alt="${escapeHtml(latest.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
                                    : `<span class="sttg-card-img-placeholder"><span>${escapeHtml(latest.title)}</span></span>`
                            }
                            <span class="sttg-author-latest-caption">Последняя тема · ${escapeHtml(latest.title)}</span>
                            <span class="sttg-author-avatar-badge" style="--author-accent:${accent};" aria-hidden="true">${
                                safeAvatar
                                    ? `<img src="${escapeHtml(safeAvatar)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
                                    : escapeHtml(monogram)
                            }</span>
                        </button>
                        <div class="sttg-author-body">
                            <div class="sttg-author-name-row">
                                <h3>${escapeHtml(a.name)}</h3>
                                ${a.verified ? '<span class="sttg-verified-star" aria-label="Проверенный автор" title="Проверенный автор">★</span>' : ''}
                                ${a.isDemo ? '<span class="sttg-badge sttg-badge-demo">Демо креатора</span>' : ''}
                            </div>
                            <div class="sttg-author-handle-row">
                                <button type="button" class="sttg-author-chip" data-sttg-act="filter-author" data-author-id="${escapeHtml(a.id)}" title="Показать все темы автора">
                                    ${escapeHtml(a.handle)}
                                </button>
                                ${authorTgkHtml}
                            </div>
                            <div class="sttg-author-stats">
                                <span>${escapeHtml(pluralThemesRu(authorThemes.length))}</span>
                                ${seriesSet.size ? `<span>· Серий: ${seriesSet.size}</span>` : ''}
                            </div>
                            <p class="sttg-author-bio">${escapeHtml(a.bio || 'Автор оформлений для SillyTavern.')}</p>
                            <div class="sttg-author-actions">
                                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="filter-author" data-author-id="${escapeHtml(a.id)}" title="Показать все темы автора">Все темы (${authorThemes.length})</button>
                                <button type="button" class="sttg-btn ${isSub ? 'sttg-btn-active' : 'sttg-btn-ghost'}" data-sttg-act="toggle-sub-author" data-author-id="${escapeHtml(a.id)}" aria-pressed="${isSub ? 'true' : 'false'}">
                                    ${isSub ? '<span>✓ Отслеживается</span>' : `${icoHeartSvg(false)}<span>Отслеживать</span>`}
                                </button>
                            </div>
                        </div>
                    </div>
                </article>`;
            })
            .join('')}
    </div>`;
}

/**
 * Возвращает список всех загруженных в SillyTavern обоев с метаданными (устройство и привязки к темам).
 */
export function buildDownloadedWallpaperItems(state = {}) {
    const rawList = Array.isArray(state.stBackgroundsList) ? state.stBackgroundsList : [];
    const metaMap = state.wallpaperMetaMap && typeof state.wallpaperMetaMap === 'object' ? state.wallpaperMetaMap : {};
    const pairedMap = state.pairedWallpapersMap && typeof state.pairedWallpapersMap === 'object' ? state.pairedWallpapersMap : {};

    const pairedThemesByBg = new Map();
    for (const [themeName, pair] of Object.entries(pairedMap)) {
        if (!pair || typeof pair !== 'object') continue;
        if (pair.desktopName) {
            if (!pairedThemesByBg.has(pair.desktopName)) pairedThemesByBg.set(pair.desktopName, []);
            pairedThemesByBg.get(pair.desktopName).push({ themeName, device: 'desktop', enabled: pair.enabled !== false });
        }
        if (pair.mobileName && pair.mobileName !== pair.desktopName) {
            if (!pairedThemesByBg.has(pair.mobileName)) pairedThemesByBg.set(pair.mobileName, []);
            pairedThemesByBg.get(pair.mobileName).push({ themeName, device: 'mobile', enabled: pair.enabled !== false });
        }
    }

    return rawList.map(filename => {
        const meta = metaMap[filename] && typeof metaMap[filename] === 'object' ? metaMap[filename] : {};
        const bindings = pairedThemesByBg.get(filename) || [];
        let device = ['desktop', 'mobile', 'any'].includes(meta.device) ? meta.device : '';
        if (!device) {
            if (bindings.some(b => b.device === 'mobile') && !bindings.some(b => b.device === 'desktop')) device = 'mobile';
            else if (bindings.some(b => b.device === 'desktop') && !bindings.some(b => b.device === 'mobile')) device = 'desktop';
            else if (/телефон|mobile|phone|моб/i.test(filename)) device = 'mobile';
            else device = 'desktop';
        }
        return {
            filename,
            src: `backgrounds/${encodeURIComponent(filename)}`,
            device,
            bindings,
            sourceTitle: String(meta.sourceTitle || '').trim(),
        };
    });
}

/**
 * Понятная панель привязки темы и обоев к текущему чату / персонажу.
 */
export function renderChatBindingPanelHtml(catalog, state = {}) {
    const chatInfo = state.chatInfo && typeof state.chatInfo === 'object'
        ? state.chatInfo
        : { isOpenChat: Boolean(state.activeChatKey), chatKey: String(state.activeChatKey || ''), characterKey: '', characterName: String(state.activeChatKey || ''), chatLabel: '' };
    const bindings = state.chatBindings && typeof state.chatBindings === 'object' ? state.chatBindings : {};
    const bindingEntries = Object.entries(bindings).filter(([, v]) => v && v.stThemeName);
    const scope = state.chatBindScope === 'character' && chatInfo.characterKey ? 'character' : 'chat';
    const targetKey = scope === 'character' ? chatInfo.characterKey : chatInfo.chatKey;
    const currentBinding = targetKey ? bindings[targetKey] : null;
    const fallbackCharBinding = !currentBinding && scope === 'chat' && chatInfo.characterKey ? bindings[chatInfo.characterKey] : null;
    const bound = currentBinding || fallbackCharBinding;
    const stripChatTimestamp = raw => String(raw || '').replace(/\s*[·\-–—]\s*[^·]*\d{4}-\d{2}-\d{2}@\d{2}h\d{2}m[^\s]*/g, '').trim();

    // Собираем список всех доступных (установленных + локальных) тем
    const allThemeNames = [];
    const seen = new Set();
    const pushName = name => {
        const clean = String(name || '').trim();
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        allThemeNames.push(clean);
    };
    if (Array.isArray(state.localThemes)) {
        for (const lt of state.localThemes) pushName(lt?.stThemeName || lt?.title);
    }
    if (Array.isArray(catalog?.themes)) {
        for (const t of catalog.themes) {
            if (state.installedMap?.[t.id] || state.activeStThemeName === t.stThemeName) pushName(t.stThemeName);
        }
    }
    if (Array.isArray(state.stThemeNamesList)) {
        for (const n of state.stThemeNamesList) pushName(n);
    }
    if (state.activeStThemeName) pushName(state.activeStThemeName);
    const selectedThemeName = state.chatBindThemeName || currentBinding?.stThemeName || state.activeStThemeName || allThemeNames[0] || '';
    const withWp = state.chatBindWithWp !== false;
    const charDisplayName = chatInfo.characterName || 'Персонаж';

    const currentHtml = chatInfo.isOpenChat
        ? `<div class="sttg-chat-bind-who">${icoBookmarkPinSvg()}<span>Открыт чат · ${escapeHtml(charDisplayName)}</span></div>
            ${
                bound
                    ? `<div class="sttg-chat-bind-status is-bound">✓ Сейчас привязана: ${escapeHtml(bound.stThemeName)}${bound.withWallpapers !== false ? ' (с обоями)' : ''}</div>`
                    : `<div class="sttg-chat-bind-status">К этому чату тема пока не привязана</div>`
            }
            ${
                chatInfo.characterKey
                    ? `<div class="sttg-chip-picker">
                        <button type="button" class="sttg-filter-chip${scope === 'chat' ? ' is-on' : ''}" data-sttg-act="chat-bind-scope" data-scope="chat">Только этот чат</button>
                        <button type="button" class="sttg-filter-chip${scope === 'character' ? ' is-on' : ''}" data-sttg-act="chat-bind-scope" data-scope="character">Все чаты с «${escapeHtml(charDisplayName)}»</button>
                    </div>`
                    : ''
            }
            <div class="sttg-form-group">
                <label class="sttg-label" for="sttgChatBindSelect">Тема</label>
                <select id="sttgChatBindSelect" class="sttg-select sttg-chat-bind-select" data-sttg-chat-bind-theme>
                    ${allThemeNames.map(n => `<option value="${escapeHtml(n)}" ${n === selectedThemeName ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
                </select>
            </div>
            <div class="sttg-setting-row sttg-chat-bind-switch-row">
                <label class="sttg-setting-text" for="sttgChatBindWp">
                    <span class="sttg-set-label">Вместе с обоями</span>
                    <span class="sttg-set-hint">Автоматически менять фон (ПК / Телефон)</span>
                </label>
                <label class="sttg-switch">
                    <input id="sttgChatBindWp" type="checkbox" role="switch" class="sttg-switch-input" data-sttg-chat-bind-wp ${withWp ? 'checked' : ''} />
                    <span class="sttg-switch-track" aria-hidden="true"></span>
                </label>
            </div>
            <div class="sttg-chat-bind-actions">
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="chat-bind-save">${icoBookmarkPinSvg()}<span>Закрепить и применить</span></button>
                ${currentBinding ? `<button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-danger" data-sttg-act="chat-bind-remove" data-bind-key="${escapeHtml(targetKey)}">Отвязать</button>` : ''}
            </div>`
        : `<div class="sttg-chat-bind-empty">
            <strong>Сейчас в Таверне не открыт чат с ботом.</strong>
            <p>Открой любой чат и нажми «Тема для чата» в шапке (или кнопку «Закрепить за чатом» внутри карточки темы) — при каждом входе в этот чат тема и её обои будут включаться автоматически.</p>
        </div>`;

    const savedListHtml = bindingEntries.length
        ? `<div class="sttg-chat-bind-list">
            ${bindingEntries
                .map(([key, b]) => {
                    const isCharWide = (key.startsWith('char:') && key.split(':').length === 2) || (key.startsWith('group:') && key.split(':').length === 2);
                    const rawLabel = b.label || (isCharWide ? key.replace(/^(?:char|group):/, '') : key);
                    const label = stripChatTimestamp(rawLabel) || rawLabel;
                    const badge = isCharWide ? 'Все чаты' : 'Чат';
                    return `<div class="sttg-chat-bind-item">
                        <div class="sttg-chat-bind-item-main">
                            <div class="sttg-chat-bind-item-top">
                                <span class="sttg-version-chip">${badge}</span>
                                <span class="sttg-chat-bind-item-name" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
                            </div>
                            <strong class="sttg-chat-bind-item-theme" title="${escapeHtml(b.stThemeName)}">${escapeHtml(b.stThemeName)}</strong>
                        </div>
                        <div class="sttg-chat-bind-item-end">
                            <span class="sttg-chat-bind-item-wp">${b.withWallpapers !== false ? `${icoWallpaperFrameSvg()}<span>с обоями</span>` : '<span>без обоев</span>'}</span>
                            <button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-xs sttg-btn-danger" data-sttg-act="chat-bind-remove" data-bind-key="${escapeHtml(key)}" aria-label="Отвязать">✕</button>
                        </div>
                    </div>`;
                })
                .join('')}
        </div>`
        : `<div class="sttg-chat-bind-empty">Пока нет закреплённых чатов</div>`;

    return `
    <div class="sttg-chat-bind-panel" role="region" aria-label="Привязка темы и обоев к чату">
        <div class="sttg-source-head">
            <div>
                <h3 class="sttg-settings-title">Тема для чата</h3>
                <p class="sttg-settings-sub">Главная тема и обои Таверны не меняются — привязка работает только внутри выбранных чатов.</p>
            </div>
            <button type="button" class="sttg-icon-close" data-sttg-act="toggle-chat-panel" aria-label="Закрыть панель привязки">${icoSketchCloseSvg()}</button>
        </div>
        <div class="sttg-chat-bind-grid">
            <div class="sttg-chat-bind-col">
                <h4 class="sttg-settings-col-title">Текущий чат</h4>
                ${currentHtml}
            </div>
            <div class="sttg-chat-bind-col">
                <h4 class="sttg-settings-col-title">Закреплённые чаты (${bindingEntries.length})</h4>
                ${savedListHtml}
            </div>
        </div>
    </div>`;
}

/**
 * Рендерит вкладку «Мои темы»: личные локальные темы пользователя (.json/.zip, превью или скетчевая иконка,
 * цвета, переименование, привязка к чату, вкл/выкл авто-обоев) + установленные темы из каталога.
 */
export function renderInstalledTabHtml(catalog, state) {
    const themes = Array.isArray(catalog?.themes) ? catalog.themes : [];
    const localThemeNames = Array.isArray(state.stThemeNamesList) ? state.stThemeNamesList : [];
    const installedThemes = themes.filter(t => Boolean(state.installedMap?.[t.id]) && (!localThemeNames.length || localThemeNames.includes(t.stThemeName) || state.activeStThemeName === t.stThemeName));
    const localThemes = Array.isArray(state.localThemes) ? state.localThemes : [];
    const localDraft = state.localDraft || {};
    const formOpen = Boolean(state.localFormOpen);
    const chatInfo = state.chatInfo || { isOpenChat: Boolean(state.activeChatKey), chatKey: String(state.activeChatKey || ''), characterKey: '', characterName: '' };
    const activeChatKey = chatInfo.chatKey || '';
    const chatBinding = (activeChatKey && state.chatBindings?.[activeChatKey]) || (chatInfo.characterKey && state.chatBindings?.[chatInfo.characterKey]) || null;
    const pairedMap = state.pairedWallpapersMap || {};
    const isEditing = Boolean(localDraft.editingId);
    const chatBtnLabel = chatInfo.isOpenChat ? `«${chatInfo.characterName || 'чат'}»` : 'чату';

    const iconPickerHtml = SKETCH_DIARY_ICONS.map(ic => {
        const on = (localDraft.sketchIconId || 'moon') === ic.id;
        return `<button type="button" class="sttg-ico-pick${on ? ' is-on' : ''}" data-sttg-act="local-pick-icon" data-icon-id="${escapeHtml(ic.id)}" title="${escapeHtml(ic.label)}" aria-pressed="${on ? 'true' : 'false'}">${renderSketchDiaryIconHtml(ic.id, sanitizeHexColor(localDraft.accentHex, '#f2a7bd'), 'sttg-sketch-ico')}</button>`;
    }).join('');
    const colorChipsHtml = COLOR_FILTERS.filter(c => c.id !== 'all')
        .map(c => {
            const on = Array.isArray(localDraft.colors) && localDraft.colors.includes(c.id);
            return `<button type="button" class="sttg-swatch-pill${on ? ' is-on' : ''}" data-sttg-act="local-toggle-color" data-color="${escapeHtml(c.id)}">
                <span class="sttg-swatch-dot" style="background:${c.swatch};"></span>${escapeHtml(c.label)}
            </button>`;
        })
        .join('');
    const platformVal = localDraft.platform || 'both';
    const designVal = localDraft.designStyle || 'detailed';
    const animVal = Boolean(localDraft.animated);

    const localFormHtml = formOpen
        ? `<div class="sttg-local-form">
            <div class="sttg-local-form-head">
                <h3>${isEditing ? 'Редактировать локальную тему' : 'Добавить свою тему локально'}</h3>
                <button type="button" class="sttg-icon-close" data-sttg-act="local-close-form" aria-label="Закрыть форму">${icoSketchCloseSvg()}</button>
            </div>
            <div class="sttg-form-grid-2">
                <div class="sttg-form-group">
                    <span class="sttg-label">1. Файл темы (.json или .zip)</span>
                    <div class="sttg-file-row">
                        <label class="sttg-btn sttg-btn-secondary-strong sttg-upload-label">
                            ${icoFolderSvg()}<span>Выбрать .json / .zip</span>
                            <input type="file" accept=".json,.zip,application/json,application/zip" data-sttg-local-file="theme" hidden />
                        </label>
                        <button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-xs" data-sttg-act="local-grab-active">${icoWallpaperFrameSvg()}<span>Взять активную из Таверны</span></button>
                        <span class="sttg-file-status">${escapeHtml(localDraft.fileLabel || (localDraft.stTheme ? `✓ ${localDraft.stTheme.name}` : 'Файл ещё не выбран'))}</span>
                    </div>
                </div>
                <div class="sttg-form-group">
                    <label class="sttg-label" for="sttgLocalTitle">2. Название темы</label>
                    <input id="sttgLocalTitle" class="sttg-input" type="text" maxlength="96" placeholder="Например: Мой ночной чат" data-sttg-local-draft="title" value="${escapeHtml(localDraft.title || '')}" />
                </div>
            </div>

            <div class="sttg-form-group">
                <span class="sttg-label">3. Цвета для сортировки</span>
                <div class="sttg-chip-picker">
                    ${colorChipsHtml}
                    <label class="sttg-swatch-pill sttg-custom-hex-pill" title="Свой акцентный цвет">
                        <input type="color" data-sttg-local-draft="accentHex" value="${escapeHtml(sanitizeHexColor(localDraft.accentHex, '#f2a7bd'))}" />
                        <span>Свой цвет</span>
                    </label>
                </div>
            </div>

            <div class="sttg-form-grid-2">
                <div class="sttg-form-group">
                    <span class="sttg-label">Оформление и анимации</span>
                    <div class="sttg-chip-picker">
                        <button type="button" class="sttg-filter-chip${designVal === 'minimal' ? ' is-on' : ''}" data-sttg-act="local-set-design" data-design="minimal">${icoMinimalSheetSvg()}<span>Минималистичная</span></button>
                        <button type="button" class="sttg-filter-chip${designVal === 'detailed' ? ' is-on' : ''}" data-sttg-act="local-set-design" data-design="detailed">${icoBrushDetailSvg()}<span>Детализированная</span></button>
                        <button type="button" class="sttg-filter-chip${animVal ? ' is-on' : ''}" data-sttg-act="local-toggle-anim">${animVal ? `${icoSparkleAnimSvg()}<span>С анимациями</span>` : `${icoMoonCalmSvg()}<span>Без анимаций</span>`}</button>
                    </div>
                </div>
                <div class="sttg-form-group">
                    <span class="sttg-label">Устройство</span>
                    <div class="sttg-chip-picker">
                        <button type="button" class="sttg-filter-chip${platformVal === 'desktop' ? ' is-on' : ''}" data-sttg-act="local-set-platform" data-platform="desktop">${icoDesktopSvg()}<span>Только ПК</span></button>
                        <button type="button" class="sttg-filter-chip${platformVal === 'mobile' ? ' is-on' : ''}" data-sttg-act="local-set-platform" data-platform="mobile">${icoMobileSvg()}<span>Только телефон</span></button>
                        <button type="button" class="sttg-filter-chip${platformVal === 'both' ? ' is-on' : ''}" data-sttg-act="local-set-platform" data-platform="both">${icoDevicesBothSvg()}<span>ПК + телефон</span></button>
                    </div>
                </div>
            </div>

            <div class="sttg-form-grid-2">
                <div class="sttg-form-group">
                    <span class="sttg-label">4. Превью (необязательно)</span>
                    <div class="sttg-upload-pair">
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoWallpaperFrameSvg()}<span>Загрузить превью${localDraft.previewDataUrl ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-sttg-local-file="preview" hidden />
                        </label>
                        ${localDraft.previewDataUrl ? '<button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-xs" data-sttg-act="local-clear-preview">Убрать превью</button>' : ''}
                    </div>
                    <span class="sttg-label sttg-mt-8">…или выбери скетчевую иконку:</span>
                    <div class="sttg-ico-picker" role="group" aria-label="Скетчевые иконки">${iconPickerHtml}</div>
                </div>
                <div class="sttg-form-group">
                    <span class="sttg-label">5. Обои к теме (необязательно)</span>
                    <div class="sttg-upload-pair">
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoDesktopSvg()}<span>Обои ПК${localDraft.wallpaperDesktopDataUrl ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-sttg-local-file="wp-desktop" hidden />
                        </label>
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoMobileSvg()}<span>Обои Телефон${localDraft.wallpaperMobileDataUrl ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-sttg-local-file="wp-mobile" hidden />
                        </label>
                    </div>
                    <span class="sttg-file-status sttg-mt-8">Можно привязать обои и позже — прямо во вкладке «Мои обои».</span>
                </div>
            </div>

            <div class="sttg-submit-cta-bar">
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="local-save-theme">${isEditing ? 'Сохранить изменения' : 'Сохранить локальную тему'}</button>
                <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="local-close-form">Отмена</button>
            </div>
        </div>`
        : '';

    const localListHtml = localThemes.length
        ? `<div class="sttg-local-section">
            <h3 class="sttg-sub-h3 sttg-head-with-ico">${icoSparkleAnimSvg()}<span>Мои локальные темы (${localThemes.length})</span></h3>
            <div class="sttg-installed-list">
                ${localThemes
                    .map(lt => {
                        const isActive = state.activeStThemeName === lt.stThemeName;
                        const isBoundHere = Boolean(chatBinding && chatBinding.stThemeName === lt.stThemeName);
                        const pair = pairedMap[lt.stThemeName];
                        const hasAnyWp = Boolean(lt.wallpaperDesktopDataUrl || lt.wallpaperMobileDataUrl || pair?.desktopName || pair?.mobileName);
                        const wpEnabled = pair ? pair.enabled !== false : true;
                        const accent = sanitizeHexColor(lt.accentHex, '#f2a7bd');
                        const thumbInner = lt.previewDataUrl
                            ? `<img src="${escapeHtml(lt.previewDataUrl)}" alt="${escapeHtml(lt.title)}" loading="lazy" />`
                            : `<div class="sttg-local-ico-thumb">${renderSketchDiaryIconHtml(lt.sketchIconId || 'moon', accent, 'sttg-sketch-ico-lg')}</div>`;
                        const ltPlatform = lt.platform === 'desktop' ? 'Только ПК' : lt.platform === 'mobile' ? 'Только телефон' : 'ПК + телефон';
                        return `
                        <div class="sttg-installed-row sttg-local-row${isActive ? ' is-active-row' : ''}">
                            <div class="sttg-installed-thumb">${thumbInner}</div>
                            <div class="sttg-installed-info">
                                <div class="sttg-installed-title-line">
                                    <h3>${escapeHtml(lt.title)}</h3>
                                    <span class="sttg-version-chip">Личная</span>
                                    ${isActive ? '<span class="sttg-badge sttg-badge-active">✓ Активна</span>' : ''}
                                    ${isBoundHere ? `<span class="sttg-badge sttg-badge-chat">${icoBookmarkPinSvg()}<span>Для ${escapeHtml(chatBtnLabel)}</span></span>` : ''}
                                </div>
                                <div class="sttg-installed-sub">
                                    ${lt.designStyle === 'minimal' ? 'Минималистичная' : 'Детализированная'} · ${lt.animated ? 'С анимациями' : 'Без анимаций'} · ${ltPlatform}
                                    ${hasAnyWp ? ` · обои ${wpEnabled ? 'вкл.' : 'выкл.'}` : ''}
                                </div>
                            </div>
                            <div class="sttg-installed-actions">
                                <button type="button" class="sttg-btn ${isActive ? 'sttg-btn-active' : 'sttg-btn-primary'}" data-sttg-act="local-apply-theme" data-local-id="${escapeHtml(lt.id)}">${isActive ? '✓ Активна' : 'Применить'}</button>
                                ${hasAnyWp ? `<button type="button" class="sttg-btn ${wpEnabled ? 'sttg-btn-secondary-strong' : 'sttg-btn-ghost'}" data-sttg-act="toggle-theme-paired-wp" data-st-theme-name="${escapeHtml(lt.stThemeName)}" title="Включить или выключить авто-смену обоев при выборе этой темы">${icoWallpaperFrameSvg()}<span>Обои: ${wpEnabled ? 'Вкл' : 'Выкл'}</span></button>` : ''}
                                <button type="button" class="sttg-btn ${isBoundHere ? 'sttg-btn-active' : 'sttg-btn-ghost'}" data-sttg-act="toggle-chat-bind-local" data-local-id="${escapeHtml(lt.id)}" title="${isBoundHere ? 'Отвязать от чата' : 'Закрепить за текущим чатом'}">${icoBookmarkPinSvg()}<span>${isBoundHere ? 'Отвязать' : `К ${escapeHtml(chatBtnLabel)}`}</span></button>
                                <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="local-edit-theme" data-local-id="${escapeHtml(lt.id)}" title="Переименовать / изменить" aria-label="Переименовать или изменить">${icoEditPenSvg()}</button>
                                <button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-danger" data-sttg-act="local-delete-theme" data-local-id="${escapeHtml(lt.id)}" title="Удалить из списка" aria-label="Удалить локальную тему">✕</button>
                            </div>
                        </div>`;
                    })
                    .join('')}
            </div>
        </div>`
        : '';

    const installedListHtml = installedThemes.length
        ? `<div class="sttg-local-section">
            <h3 class="sttg-sub-h3 sttg-head-with-ico">${icoFolderSvg()}<span>Установленные из витрины (${installedThemes.length})</span></h3>
            <div class="sttg-installed-list">
                ${installedThemes
                    .map(t => {
                        const inst = state.installedMap[t.id];
                        const isActive = state.activeStThemeName === t.stThemeName;
                        const isBoundHere = Boolean(chatBinding && chatBinding.stThemeName === t.stThemeName);
                        const hasUpdate = inst && compareVersions(t.version, inst.version) > 0;
                        const safePrev = pickThemeFramePreview(t, 'desktop');
                        const pair = pairedMap[t.stThemeName];
                        const hasAnyWp = Boolean(getThemeWallpapers(t).length > 0 || pair?.desktopName || pair?.mobileName);
                        const wpEnabled = pair ? pair.enabled !== false : true;

                        return `
                        <div class="sttg-installed-row${isActive ? ' is-active-row' : ''}">
                            <div class="sttg-installed-thumb" data-sttg-act="open-detail" data-theme-id="${escapeHtml(t.id)}">
                                ${safePrev ? `<img src="${escapeHtml(safePrev)}" alt="${escapeHtml(t.title)}" loading="lazy" referrerpolicy="no-referrer" />` : ''}
                            </div>
                            <div class="sttg-installed-info">
                                <div class="sttg-installed-title-line">
                                    <h3>${escapeHtml(t.title)}</h3>
                                    <span class="sttg-version-chip">v${escapeHtml(inst?.version || t.version)}</span>
                                    ${isActive ? '<span class="sttg-badge sttg-badge-active">✓ Активна</span>' : ''}
                                    ${isBoundHere ? `<span class="sttg-badge sttg-badge-chat">${icoBookmarkPinSvg()}<span>Для ${escapeHtml(chatBtnLabel)}</span></span>` : ''}
                                    ${hasUpdate ? `<span class="sttg-badge sttg-badge-update">Доступно v${escapeHtml(t.version)}</span>` : ''}
                                </div>
                                <div class="sttg-installed-sub">
                                    Автор: <strong>${escapeHtml(t.author?.handle || '')}</strong> · ${escapeHtml(formatByteSize(t.files?.sizeBytes || 0))}
                                    ${hasAnyWp ? ` · авто-обои: ${wpEnabled ? 'вкл.' : 'выкл.'}` : ''}
                                </div>
                            </div>
                            <div class="sttg-installed-actions">
                                ${
                                    hasUpdate
                                        ? `<button type="button" class="sttg-btn sttg-btn-update" data-sttg-act="update-theme" data-theme-id="${escapeHtml(t.id)}">Обновить v${escapeHtml(t.version)}</button>`
                                        : ''
                                }
                                <button type="button" class="sttg-btn ${isActive ? 'sttg-btn-active' : 'sttg-btn-primary'}" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(t.id)}">
                                    ${isActive ? '✓ Активна' : 'Применить'}
                                </button>
                                ${
                                    hasAnyWp
                                        ? `<button type="button" class="sttg-btn ${wpEnabled ? 'sttg-btn-secondary-strong' : 'sttg-btn-ghost'}" data-sttg-act="toggle-theme-paired-wp" data-st-theme-name="${escapeHtml(t.stThemeName)}" title="Включить или выключить привязанные обои (ПК / Телефон) для этой темы">${icoWallpaperFrameSvg()}<span>Обои: ${wpEnabled ? 'Вкл' : 'Выкл'}</span></button>`
                                        : ''
                                }
                                <button type="button" class="sttg-btn ${isBoundHere ? 'sttg-btn-active' : 'sttg-btn-ghost'}" data-sttg-act="toggle-chat-bind" data-theme-id="${escapeHtml(t.id)}" title="${isBoundHere ? 'Отвязать от чата' : 'Закрепить тему за этим чатом'}">${icoBookmarkPinSvg()}<span>${isBoundHere ? 'Отвязать' : `К ${escapeHtml(chatBtnLabel)}`}</span></button>
                                <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="open-detail" data-theme-id="${escapeHtml(t.id)}">Детали</button>
                            </div>
                        </div>`;
                    })
                    .join('')}
            </div>
        </div>`
        : '';

    const emptyHint =
        !localThemes.length && !installedThemes.length && !formOpen
            ? `<div class="sttg-empty-box">
                <div class="sttg-empty-icon">${icoFolderSvg()}</div>
                <h3>Пока нет своих или установленных тем</h3>
                <p>Загрузи свою тему (.json или .zip) прямо сюда или выбери тему во вкладке «Витрина».</p>
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="local-open-form">${icoPlusSketchSvg()}<span>Загрузить свою тему</span></button>
            </div>`
            : '';

    return `
    <div class="sttg-section-intro">
        <div>
            <span class="sttg-eyebrow">Моя коллекция и локальные темы</span>
            <h2 class="sttg-section-h2">Мои темы (${installedThemes.length + localThemes.length})</h2>
            <p class="sttg-section-note">Загружай свои темы с обоями или без, включай/выключай авто-обои для каждой темы и закрепляй темы за чатами.</p>
        </div>
        <div class="sttg-section-actions">
            ${
                !formOpen
                    ? `<button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="local-open-form">${icoPlusSketchSvg()}<span>Загрузить свою тему (.json / .zip)</span></button>
                       <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="local-grab-active-open">${icoWallpaperFrameSvg()}<span>Сохранить активную из Таверны</span></button>`
                    : ''
            }
        </div>
    </div>
    ${localFormHtml}
    ${localListHtml}
    ${installedListHtml}
    ${emptyHint}`;
}

/**
 * Рендерит вкладку «Мои обои»: ТОЛЬКО реально загруженные/сохранённые в SillyTavern обои
 * (с фильтрами Для ПК / Для телефона / Привязанные, сменой тега устройства и привязкой к активной теме).
 */
export function renderWallpapersTabHtml(catalog, state) {
    const allItems = buildDownloadedWallpaperItems(state);
    const deviceFilter = state.wallpaperDeviceFilter || 'all';
    const pcCount = allItems.filter(w => w.device === 'desktop' || w.device === 'any').length;
    const mobCount = allItems.filter(w => w.device === 'mobile' || w.device === 'any').length;
    const pairedCount = allItems.filter(w => w.bindings.length > 0).length;
    const items = allItems.filter(wp => {
        if (deviceFilter === 'desktop') return wp.device === 'desktop' || wp.device === 'any';
        if (deviceFilter === 'mobile') return wp.device === 'mobile' || wp.device === 'any';
        if (deviceFilter === 'paired') return wp.bindings.length > 0;
        return true;
    });
    const activeBg = String(state.activeStBackgroundName || '');
    const activeTheme = String(state.activeStThemeName || '');
    const activePair = activeTheme ? state.pairedWallpapersMap?.[activeTheme] : null;

    return `
    <div class="sttg-section-intro">
        <div>
            <span class="sttg-eyebrow">Библиотека загруженных фонов</span>
            <h2 class="sttg-section-h2">Мои обои (${allItems.length})</h2>
            <p class="sttg-section-note">Здесь хранятся только уже загруженные в Таверну обои — меняй фон в 1 клик или привязывай ПК/телефонные обои к активной теме${activeTheme ? ` <strong>«${escapeHtml(activeTheme)}»</strong>` : ''}.</p>
        </div>
        <div class="sttg-section-actions">
            <label class="sttg-btn sttg-btn-primary sttg-upload-label">
                ${icoPlusSketchSvg()}<span>Загрузить обои ПК</span>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-sttg-upload-bg="desktop" hidden />
            </label>
            <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                ${icoPlusSketchSvg()}<span>Загрузить обои Телефон</span>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-sttg-upload-bg="mobile" hidden />
            </label>
            <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="refresh-wallpapers" title="Перечитать папку backgrounds/" aria-label="Обновить список обоев">${icoRefreshSvg()}</button>
        </div>
    </div>
    <div class="sttg-chip-picker sttg-wp-tabs" role="group" aria-label="Фильтр библиотеки обоев">
        <button type="button" class="sttg-filter-chip${deviceFilter === 'all' ? ' is-on' : ''}" data-sttg-act="set-wp-filter" data-wp-device="all">Все загруженные (${allItems.length})</button>
        <button type="button" class="sttg-filter-chip${deviceFilter === 'desktop' ? ' is-on' : ''}" data-sttg-act="set-wp-filter" data-wp-device="desktop">${icoDesktopSvg()}<span>Для ПК (${pcCount})</span></button>
        <button type="button" class="sttg-filter-chip${deviceFilter === 'mobile' ? ' is-on' : ''}" data-sttg-act="set-wp-filter" data-wp-device="mobile">${icoMobileSvg()}<span>Для телефона (${mobCount})</span></button>
        <button type="button" class="sttg-filter-chip${deviceFilter === 'paired' ? ' is-on' : ''}" data-sttg-act="set-wp-filter" data-wp-device="paired">${icoBookmarkPinSvg()}<span>Привязанные (${pairedCount})</span></button>
    </div>
    ${
        items.length
            ? `<div class="sttg-wp-grid">
                ${items
                    .map((wp, idx) => {
                        const isNow = activeBg && activeBg === wp.filename;
                        const isPairDesk = Boolean(activePair && activePair.desktopName === wp.filename);
                        const isPairMob = Boolean(activePair && activePair.mobileName === wp.filename);
                        const imgLoadingAttrs = idx < 16 ? 'loading="eager"' : 'loading="lazy" decoding="async"';
                        const devLabelHtml = wp.device === 'mobile'
                            ? `${icoMobileSvg()}<span>Телефон</span>`
                            : wp.device === 'desktop'
                                ? `${icoDesktopSvg()}<span>ПК</span>`
                                : `${icoDevicesBothSvg()}<span>Универс.</span>`;
                        const bindHint = wp.bindings.length
                            ? wp.bindings.map(b => `${b.themeName} (${b.device === 'mobile' ? 'моб' : 'ПК'})`).join(', ')
                            : wp.sourceTitle || 'В папке backgrounds/';
                        return `
                        <article class="sttg-wp-card${wp.device === 'mobile' ? ' is-mobile-wp' : ''}${isNow ? ' is-active-wp' : ''}">
                            <div class="sttg-wp-thumb">
                                <img src="${escapeHtml(wp.src)}" alt="${escapeHtml(wp.filename)}" ${imgLoadingAttrs} />
                                <button type="button" class="sttg-wp-badge sttg-wp-badge-btn" data-sttg-act="cycle-wp-device" data-wp-name="${escapeHtml(wp.filename)}" title="Нажми, чтобы поменять тип: ПК / Телефон / Универсальные">${devLabelHtml}</button>
                                ${isNow ? '<span class="sttg-wp-saved">✓ Сейчас на фоне</span>' : ''}
                            </div>
                            <div class="sttg-wp-body">
                                <div class="sttg-wp-title" title="${escapeHtml(wp.filename)}">${escapeHtml(wp.filename)}</div>
                                <div class="sttg-wp-sub" title="${escapeHtml(bindHint)}">${wp.bindings.length ? icoBookmarkPinSvg() : ''}<span>${escapeHtml(bindHint)}</span></div>
                                <div class="sttg-wp-actions">
                                    <button type="button" class="sttg-btn ${isNow ? 'sttg-btn-active' : 'sttg-btn-primary'} sttg-btn-xs" data-sttg-act="apply-local-bg" data-wp-name="${escapeHtml(wp.filename)}">${isNow ? '✓ Активны' : 'Применить'}</button>
                                    ${
                                        activeTheme
                                            ? `<button type="button" class="sttg-btn ${isPairDesk ? 'sttg-btn-active' : 'sttg-btn-ghost'} sttg-btn-xs" data-sttg-act="pair-wp-to-active" data-wp-name="${escapeHtml(wp.filename)}" data-wp-slot="desktop" title="Привязать как ПК-обои к активной теме">${isPairDesk ? '✓ ПК' : `${icoBookmarkPinSvg()}<span>ПК</span>`}</button>
                                               <button type="button" class="sttg-btn ${isPairMob ? 'sttg-btn-active' : 'sttg-btn-ghost'} sttg-btn-xs" data-sttg-act="pair-wp-to-active" data-wp-name="${escapeHtml(wp.filename)}" data-wp-slot="mobile" title="Привязать как мобильные обои к активной теме">${isPairMob ? '✓ Моб' : `${icoBookmarkPinSvg()}<span>Моб</span>`}</button>`
                                            : ''
                                    }
                                </div>
                            </div>
                        </article>`;
                    })
                    .join('')}
            </div>`
            : `<div class="sttg-empty-box">
                <div class="sttg-empty-icon">${icoWallpaperFrameSvg()}</div>
                <h3>${allItems.length ? 'Под этот фильтр обоев нет' : 'В библиотеке пока нет загруженных обоев'}</h3>
                <p>Загрузи свои обои кнопками выше — или открой любую тему на «Витрине» и нажми «Установить с обоями» / «Скачать только обои».</p>
            </div>`
    }`;
}

export const SLOPPY_HELPER_BOT_URL = 'https://t.me/SloppyHelper_bot';
export const SLOPPY_CHANNEL_URL = 'https://t.me/sillysloppy';
export const SITE_SUBMIT_URL = 'https://sloppyvrush.github.io/SillyTavern-Themateka/#submit';

/**
 * Рендерит вкладку «Предложить тему» — чистый и дружелюбный конструктор пакета для авторов (без технических галочек capabilities!).
 */
export function renderSubmitTabHtml(draft, catalog, mode = 'st') {
    const botUrl = sanitizeUrl(catalog?.botUrl || SLOPPY_HELPER_BOT_URL, { allowLocalHttp: false }) || SLOPPY_HELPER_BOT_URL;
    const previewImg = sanitizeUrl(draft.previewDesktopDataUrl || '', { allowDataImage: true });
    const accent = sanitizeHexColor(draft.palette?.[2], '#eb5e91');
    const { categories, styleLabels } = resolveCatalogCategories(catalog);
    const derivedAuthor = deriveCreatorAuthorFields(draft);
    const authorIdentityVal = draft.authorName !== undefined && draft.authorName !== ''
        ? draft.authorName
        : (draft.authorHandle || '');
    const safeDraftUrlVal = /^\s*(?:javascript|vbscript|data|file)\s*:/i.test(String(draft.authorUrl || ''))
        ? ''
        : String(draft.authorUrl || '');
    const cleanSuggestedCat = String(draft.suggestedCategory || '').trim().slice(0, 40);

    return `
    <div class="sttg-section-intro">
        <div>
            <span class="sttg-eyebrow">ДЛЯ КРЕАТОРОВ СООБЩЕСТВА</span>
            <h2 class="sttg-section-h2">Предложить свою тему в витрину</h2>
        </div>
        <p class="sttg-section-note">Заполни карточку, прикрепи тему <code>.json</code>, превью и обои — конструктор проверит безопасность CSS и соберёт готовый <code>theme-pack.json</code> для отправки в Telegram-бота модерации.</p>
    </div>

    <div class="sttg-submit-layout">
        <form class="sttg-submit-form" id="sttgSubmitForm" novalidate>
            <div class="sttg-form-group">
                <label class="sttg-label">1. Источник темы SillyTavern (<code>.json</code>)</label>
                <div class="sttg-file-row">
                    ${
                        mode === 'st'
                            ? `<button type="button" class="sttg-btn sttg-btn-secondary-strong" data-sttg-act="grab-current-st-theme">${icoSparkleAnimSvg()}<span>Взять мою активную тему из Таверны</span></button>`
                            : ''
                    }
                    <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                        ${icoFolderSvg()}<span>Загрузить .json файл</span>
                        <input type="file" accept=".json,application/json" data-sttg-file="st-theme-json" hidden />
                    </label>
                    <span class="sttg-file-status">${escapeHtml(draft.stThemeLoadedLabel || 'Файл ещё не выбран')}</span>
                </div>
            </div>

            <div class="sttg-form-grid-2">
                <div class="sttg-form-group">
                    <label class="sttg-label" for="sttgSubTitle">Название темы</label>
                    <input id="sttgSubTitle" class="sttg-input" type="text" maxlength="96" placeholder="Например: Туманный рассвет" data-sttg-draft="title" value="${escapeHtml(draft.title || '')}" />
                </div>
                <div class="sttg-form-group">
                    <label class="sttg-label" for="sttgSubAuthorName">Твой ник / название</label>
                    <input id="sttgSubAuthorName" class="sttg-input" type="text" maxlength="64" placeholder="@my_nick или имя автора" data-sttg-draft="authorName" value="${escapeHtml(authorIdentityVal)}" />
                </div>
            </div>

            <div class="sttg-form-group">
                <label class="sttg-label" for="sttgSubUrl">Ссылка на твой ТГ-канал (например https://t.me/... или @канал)</label>
                <input id="sttgSubUrl" class="sttg-input" type="text" maxlength="160" placeholder="https://t.me/... или @канал" data-sttg-draft="authorUrl" value="${escapeHtml(safeDraftUrlVal)}" />
            </div>

            <div class="sttg-form-group">
                <label class="sttg-label" for="sttgSubDesc">Короткое описание атмосферы</label>
                <textarea id="sttgSubDesc" class="sttg-textarea" rows="2" maxlength="380" placeholder="Расскажи в 1–2 предложениях про настроение и особенности оформления..." data-sttg-draft="description">${escapeHtml(draft.description || '')}</textarea>
            </div>

            <div class="sttg-form-group">
                <span class="sttg-label">2. Цвета и категории стиля в витрине</span>
                <div class="sttg-chip-picker">
                    ${COLOR_FILTERS.filter(c => c.id !== 'all')
                        .map(c => {
                            const on = Array.isArray(draft.colors) && draft.colors.includes(c.id);
                            return `<button type="button" class="sttg-swatch-pill${on ? ' is-on' : ''}" data-sttg-act="toggle-draft-color" data-color="${escapeHtml(c.id)}">
                                <span class="sttg-swatch-dot" style="background:${c.swatch};"></span>
                                ${escapeHtml(c.label)}
                            </button>`;
                        })
                        .join('')}
                </div>
                <div class="sttg-chip-picker sttg-mt-8">
                    <button type="button" class="sttg-filter-chip${draft.animated ? ' is-on' : ''}" data-sttg-act="toggle-draft-bool" data-field="animated">${icoSparkleAnimSvg()}<span>С анимациями</span></button>
                    <button type="button" class="sttg-filter-chip${!draft.animated ? ' is-on' : ''}" data-sttg-act="set-draft-static">${icoMoonCalmSvg()}<span>Без анимаций</span></button>
                    <button type="button" class="sttg-filter-chip${draft.minimalism ? ' is-on' : ''}" data-sttg-act="toggle-draft-bool" data-field="minimalism">${icoMinimalSheetSvg()}<span>Минималистичная</span></button>
                    <button type="button" class="sttg-filter-chip${!draft.minimalism ? ' is-on' : ''}" data-sttg-act="toggle-draft-bool" data-field="minimalism">${icoBrushDetailSvg()}<span>Детализированная</span></button>
                </div>
            </div>

            <div class="sttg-form-grid-2">
                <div class="sttg-form-group">
                    <span class="sttg-label">3. Скриншоты-превью</span>
                    <div class="sttg-upload-pair">
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoDesktopSvg()}<span>Превью ПК${draft.previewDesktopDataUrl ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="preview-desktop" hidden />
                        </label>
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoMobileSvg()}<span>Превью Моб${draft.previewMobileDataUrl ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="preview-mobile" hidden />
                        </label>
                    </div>
                </div>
                <div class="sttg-form-group">
                    <span class="sttg-label">4. Обои темы (необязательно)</span>
                    <div class="sttg-upload-pair">
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoWallpaperFrameSvg()}<span>Обои ПК${draft.wallpaperDesktop ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="wallpaper-desktop" hidden />
                        </label>
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            ${icoMobileSvg()}<span>Обои Моб${draft.wallpaperMobile ? ' ✓' : ''}</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="wallpaper-mobile" hidden />
                        </label>
                    </div>
                </div>
            </div>

            <div class="sttg-submit-cta-bar">
                <button type="button" class="sttg-btn sttg-btn-primary sttg-btn-lg" data-sttg-act="export-theme-pack">${icoDownloadSvg()}<span>Скачать готовый theme-pack.json</span></button>
                <a class="sttg-btn sttg-btn-secondary-strong sttg-btn-lg" href="${escapeHtml(botUrl)}" target="_blank" rel="noopener noreferrer">${icoPlaneSvg()}<span>Отправить в @SloppyHelper_bot</span>${icoArrowUpRightSvg()}</a>
                <a class="sttg-btn sttg-btn-ghost sttg-btn-lg" href="${escapeHtml(botUrl)}" target="_blank" rel="noopener noreferrer"><span>Баг-репорт (@SloppyHelper_bot)</span></a>
            </div>
        </form>

        <aside class="sttg-submit-preview-col">
            <span class="sttg-eyebrow">ЖИВОЕ ПРЕВЬЮ КАРТОЧКИ</span>
            <article class="sttg-card" style="--sttg-card-accent: ${accent};">
                <div class="sttg-card-sheet">
                    <div class="sttg-card-media is-desktop-frame">
                        ${
                            previewImg
                                ? `<img class="sttg-card-img" src="${escapeHtml(previewImg)}" alt="Превью" referrerpolicy="no-referrer" />`
                                : `<div class="sttg-card-img-placeholder"><span>Загрузи скриншот ПК для превью</span></div>`
                        }
                        <div class="sttg-card-badges-top">
                            <span class="sttg-badge sttg-badge-new">● NEW</span>
                            <span class="sttg-badge ${draft.animated ? 'sttg-badge-anim' : 'sttg-badge-static'}">${draft.animated ? `${icoSparkleAnimSvg()}<span>Анимации</span>` : `${icoMoonCalmSvg()}<span>Без анимаций</span>`}</span>
                        </div>
                    </div>
                    <div class="sttg-card-body">
                        <div class="sttg-card-head-row">
                            <h3 class="sttg-card-title">${escapeHtml(draft.title || 'Название твоей темы')}</h3>
                            <div class="sttg-card-author-group" data-sttg-live-author-group="1">
                                <span class="sttg-author-chip">${escapeHtml(derivedAuthor.handle)}</span>
                                ${renderCreatorChannelLinkHtml(derivedAuthor.url, derivedAuthor.channelTitle)}
                            </div>
                        </div>
                        <p class="sttg-card-desc">${escapeHtml(draft.description || 'Здесь появится описание твоей темы в витрине.')}</p>
                        <div class="sttg-card-tags-row" data-sttg-live-tags="1">
                            ${(draft.styles || ['art']).slice(0, 2).map(s => `<span class="sttg-pill-tag">${escapeHtml(styleLabels[s] || STYLE_LABELS[s] || s)}</span>`).join('')}
                            ${draft.minimalism && !(draft.styles || []).slice(0, 2).includes('minimalism') ? '<span class="sttg-pill-tag">Минимализм</span>' : ''}
                            ${cleanSuggestedCat ? `<span class="sttg-pill-tag sttg-pill-suggested">+ ${escapeHtml(cleanSuggestedCat)}</span>` : ''}
                        </div>
                    </div>
                </div>
            </article>
        </aside>
    </div>`;
}

/**
 * Рендерит модалку детального просмотра выбранной темы (крупные превью ПК/Телефон, палитра, описание, установка с обоями).
 */
export function renderDetailDrawerHtml(theme, allThemes, state, styleLabels = STYLE_LABELS) {
    if (!theme) return '';
    const media = getThemeMedia(theme);
    const list = media.previews;
    const mediaTab = (state.detailTab === 'splash' && media.splash) || (!list.length && media.splash) ? 'splash' : 'previews';
    let mediaIndex = Number.isInteger(state.detailMediaIndex) ? state.detailMediaIndex : -1;
    if (mediaIndex < 0 || mediaIndex >= list.length) {
        mediaIndex = state.detailFrame === 'mobile' ? Math.max(0, list.findIndex(p => p.kind === 'mobile')) : 0;
    }
    const currentMedia = mediaTab === 'splash' ? media.splash : list[mediaIndex] || null;
    const detailStageHtml = renderDetailMediaStageHtml(theme, media, mediaTab, mediaIndex, currentMedia);
    const accent = sanitizeHexColor(theme.series?.variantColor || theme.palette?.[2], '#eb5e91');
    const localThemeNames = Array.isArray(state.stThemeNamesList) ? state.stThemeNamesList : [];
    const inStList = state.mode === 'st' && localThemeNames.length > 0 ? localThemeNames.includes(theme.stThemeName) : true;
    const isActive = state.mode === 'st' && state.activeStThemeName === theme.stThemeName;
    const inst = state.mode === 'st' && !inStList && !isActive ? null : state.installedMap?.[theme.id];
    const isInstalled = Boolean(isActive || inst);
    const hasUpdate = Boolean(inst && compareVersions(theme.version, inst.version) > 0);
    const seriesVariants =
        theme.series?.id && Array.isArray(allThemes)
            ? allThemes.filter(t => t.series?.id === theme.series.id).sort((a, b) => (a.series?.order || 0) - (b.series?.order || 0))
            : [];
    const authorThemesCount = Array.isArray(allThemes)
        ? allThemes.filter(t => t.author?.id === theme.author?.id).length
        : 1;
    const authorTgkHtml = renderCreatorChannelLinkHtml(theme.author?.url, theme.author?.channelTitle);

    const safeThemeJson = sanitizeUrl(theme.files?.themeJson || '', { allowLocalHttp: true });
    const safeBgPc = sanitizeUrl(theme.files?.wallpaperDesktop || '', { allowLocalHttp: true });
    const safeBgMob = sanitizeUrl(theme.files?.wallpaperMobile || '', { allowLocalHttp: true });
    const themeWallpapers = getThemeWallpapers(theme);
    const chatInfo = state.chatInfo || { isOpenChat: Boolean(state.activeChatKey), chatKey: String(state.activeChatKey || ''), characterKey: '', characterName: '' };
    const activeChatKey = chatInfo.chatKey || '';
    const isBoundHere = Boolean(
        (activeChatKey && state.chatBindings?.[activeChatKey]?.stThemeName === theme.stThemeName)
        || (chatInfo.characterKey && state.chatBindings?.[chatInfo.characterKey]?.stThemeName === theme.stThemeName)
    );
    const pairEntry = state.pairedWallpapersMap?.[theme.stThemeName];
    const pairedWpEnabled = pairEntry ? pairEntry.enabled !== false : (state.installWallpapers !== false);
    const chatBindText = isBoundHere
        ? `✓ Закреплена за ${chatInfo.characterName ? `«${chatInfo.characterName}»` : 'чатом'}`
        : (chatInfo.isOpenChat ? `Закрепить за «${chatInfo.characterName || 'чатом'}»` : 'Закрепить за чатом');
    const isMin = isThemeMinimal(theme);
    const platform = getThemePlatform(theme);
    const platformLabel = getThemePlatformLabel(platform);
    const detailEyebrow =
        theme.collection && theme.series?.title
            ? `${theme.collection} · ${theme.series.title}`
            : theme.series?.title || theme.collection || 'Карточка темы';
    const showDetailStats = state?.settings?.statsEnabled !== false;
    const detailStats = theme?.stats || { likes: 0, downloads: 0, liked: false };
    const detailStatsHtml = showDetailStats
        ? `<div class="sttg-stats-inline">
                <button type="button" class="sttg-like-btn${detailStats.liked ? ' is-liked' : ''}" data-sttg-act="like" data-theme-id="${escapeHtml(theme.id)}" aria-pressed="${detailStats.liked ? 'true' : 'false'}" title="${detailStats.liked ? 'Убрать лайк' : 'Нравится'}">
                    <span class="sttg-like-ico" aria-hidden="true">${icoHeartSvg(Boolean(detailStats.liked))}</span>
                    <span class="sttg-like-num">${escapeHtml(formatCount(detailStats.likes))}</span>
                </button>
                <span class="sttg-dl-count" title="Скачиваний">
                    <span class="sttg-dl-ico" aria-hidden="true">${icoDownloadSvg()}</span>
                    <span>${escapeHtml(formatCount(detailStats.downloads))}</span>
                </span>
            </div>`
        : '';
    const detailWallpapersHtml =
        themeWallpapers.length > 0
            ? `<div class="sttg-detail-wps" id="sttgDetailWallpapers">
                <span class="sttg-meta-caption sttg-head-with-ico">${icoWallpaperFrameSvg()}<span>Обои темы (${themeWallpapers.length}):</span></span>
                <div class="sttg-detail-wp-grid">
                    ${themeWallpapers
                        .map(wp => {
                            const devIcon = wp.device === 'mobile' ? icoMobileSvg() : icoDesktopSvg();
                            return `<div class="sttg-detail-wp-card">
                                <div class="sttg-detail-wp-thumb">
                                    <img src="${escapeHtml(wp.src)}" alt="${escapeHtml(wp.label)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
                                    <span class="sttg-detail-wp-tag">${devIcon} ${escapeHtml(wp.label)}</span>
                                </div>
                                <div class="sttg-detail-wp-actions">
                                    ${
                                        state.mode === 'st'
                                            ? `<button type="button" class="sttg-btn sttg-btn-primary sttg-btn-xs" data-sttg-act="apply-wallpaper" data-wp-src="${escapeHtml(wp.src)}" data-wp-name="${escapeHtml(wp.filename)}">На фон</button>
                                               <button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-xs" data-sttg-act="save-wallpaper" data-wp-src="${escapeHtml(wp.src)}" data-wp-name="${escapeHtml(wp.filename)}">В Мои обои</button>
                                               <a class="sttg-btn sttg-btn-ghost sttg-btn-xs" href="${escapeHtml(wp.src)}" download="${escapeHtml(wp.filename)}" data-sttg-external-link="1" title="Скачать файл обоев" aria-label="Скачать файл обоев">${icoDownloadSvg()}</a>`
                                            : `<a class="sttg-btn sttg-btn-ghost sttg-btn-xs" href="${escapeHtml(wp.src)}" download="${escapeHtml(wp.filename)}" data-sttg-external-link="1">${icoDownloadSvg()} Скачать файл</a>`
                                    }
                                </div>
                            </div>`;
                        })
                        .join('')}
                </div>
            </div>`
            : '';

    const topbarPinBtnHtml =
        state.mode === 'st'
            ? `<button type="button" class="sttg-btn sttg-detail-pin-btn${isBoundHere ? ' is-pinned' : ''}" data-sttg-act="toggle-chat-bind" data-theme-id="${escapeHtml(theme.id)}" aria-pressed="${isBoundHere ? 'true' : 'false'}" title="${isBoundHere ? 'Отвязать тему от чата' : 'Закрепить тему за открытым чатом'}">${icoBookmarkPinSvg()}<span>${escapeHtml(chatBindText)}</span></button>`
            : '';

    const hasWpsInDetail = themeWallpapers.length > 0;
    const detailSecondaryBtns = [];
    if (hasWpsInDetail) {
        if (!isActive) {
            detailSecondaryBtns.push(
                `<button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="install-theme-no-wp" data-theme-id="${escapeHtml(theme.id)}" title="Применить или установить тему, не меняя текущие обои">Только тему</button>`
            );
            detailSecondaryBtns.push(
                `<button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="download-theme-wallpapers" data-theme-id="${escapeHtml(theme.id)}" title="Скачать обои этой темы в «Мои обои», не меняя текущую тему">${icoWallpaperFrameSvg()}<span>Скачать обои (${themeWallpapers.length})</span></button>`
            );
        } else {
            detailSecondaryBtns.push(
                `<button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="download-theme-wallpapers" data-theme-id="${escapeHtml(theme.id)}" title="Скачать обои этой темы в «Мои обои», не меняя текущую тему">${icoWallpaperFrameSvg()}<span>Скачать обои (${themeWallpapers.length})</span></button>`
            );
            detailSecondaryBtns.push(
                `<button type="button" class="sttg-btn ${pairedWpEnabled ? 'sttg-btn-secondary-strong is-auto-wp-on' : 'sttg-btn-ghost'}" data-sttg-act="toggle-theme-paired-wp" data-st-theme-name="${escapeHtml(theme.stThemeName)}" aria-pressed="${pairedWpEnabled ? 'true' : 'false'}" title="Включить или выключить привязанные обои ПК/Телефон при выборе этой темы">${icoWallpaperFrameSvg()}<span>Авто-обои: ${pairedWpEnabled ? 'Вкл' : 'Выкл'}</span></button>`
            );
        }
    }
    const detailSecondaryRowHtml = detailSecondaryBtns.length
        ? `<div class="sttg-detail-secondary-row${detailSecondaryBtns.length === 1 ? ' is-single' : ''}">${detailSecondaryBtns.join('')}</div>`
        : '';
    const detailAutoWpRowHtml =
        hasWpsInDetail && !isActive
            ? `<div class="sttg-detail-auto-wp-row">
                <span class="sttg-detail-auto-wp-label">Авто-обои при выборе темы</span>
                <button type="button" class="sttg-detail-auto-wp-pill${pairedWpEnabled ? ' is-on' : ''}" data-sttg-act="toggle-theme-paired-wp" data-st-theme-name="${escapeHtml(theme.stThemeName)}" aria-pressed="${pairedWpEnabled ? 'true' : 'false'}" title="Включить или выключить привязанные обои ПК/Телефон при выборе этой темы">${pairedWpEnabled ? 'Вкл' : 'Выкл'}</button>
            </div>`
            : '';

    const detailInstallBoxHtml =
        state.mode === 'st'
            ? `<div class="sttg-detail-install-box">
                <div class="sttg-detail-cta-row">
                    ${
                        hasUpdate
                            ? `<button type="button" class="sttg-btn sttg-btn-update sttg-btn-lg" data-sttg-act="update-theme" data-theme-id="${escapeHtml(theme.id)}">Обновить (v${escapeHtml(theme.version)})</button>`
                            : hasWpsInDetail && !isActive
                              ? `<button type="button" class="sttg-btn sttg-btn-primary sttg-btn-lg" data-sttg-act="apply-theme-with-wp" data-theme-id="${escapeHtml(theme.id)}">${isInstalled ? 'Применить с обоями' : 'Установить с обоями'}</button>`
                              : isInstalled
                                ? `<button type="button" class="sttg-btn ${isActive ? 'sttg-btn-active' : 'sttg-btn-primary'} sttg-btn-lg" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(theme.id)}">${isActive ? '✓ Тема активна' : 'Применить'}</button>`
                                : `<button type="button" class="sttg-btn sttg-btn-primary sttg-btn-lg" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}">Установить</button>`
                    }
                </div>
                ${detailSecondaryRowHtml}
                ${detailAutoWpRowHtml}
            </div>`
            : `<div class="sttg-detail-install-box">
                <div class="sttg-detail-cta-row">
                    ${safeThemeJson ? `<a class="sttg-btn sttg-btn-primary sttg-btn-lg" href="${escapeHtml(safeThemeJson)}" download="${escapeHtml(theme.stThemeName || theme.slug)}.json">${icoDownloadSvg()}<span>Скачать тему (.json)</span></a>` : ''}
                </div>
                <p class="sttg-web-hint">Или установи расширение <strong>SillyTavern-Themateka</strong> в свою Таверну, чтобы применять темы и парные обои в 1 клик!</p>
            </div>`;

    return `
    <div class="sttg-detail-overlay" data-sttg-act="close-detail-backdrop">
        <div class="sttg-detail-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(theme.title)}" style="--sttg-card-accent: ${accent};">
            <div class="sttg-detail-topbar">
                <div class="sttg-detail-breadcrumbs">
                    <span class="sttg-eyebrow">${escapeHtml(detailEyebrow)}</span>
                    <span class="sttg-version-chip">v${escapeHtml(theme.version)}</span>
                    ${theme.isDemoCreator ? '<span class="sttg-badge sttg-badge-demo">Демо другого креатора</span>' : ''}
                </div>
                <div class="sttg-detail-topbar-actions">
                    ${topbarPinBtnHtml}
                    <button type="button" class="sttg-icon-close" data-sttg-act="close-detail" aria-label="Закрыть предпросмотр">${icoSketchCloseSvg()}</button>
                </div>
            </div>

            <div class="sttg-detail-grid">
                <div class="sttg-detail-left-col">
                    ${detailStageHtml}
                    ${detailInstallBoxHtml}
                </div>

                <div class="sttg-detail-meta">
                    <div class="sttg-detail-title-row">
                        <h2 class="sttg-detail-title">${escapeHtml(theme.title)}</h2>
                        ${detailStatsHtml}
                    </div>
                    <div class="sttg-detail-author-row">
                        <button type="button" class="sttg-author-chip" data-sttg-act="filter-author" data-author-id="${escapeHtml(theme.author.id)}" title="Показать все темы автора">
                            ${escapeHtml(theme.author.name)} (${escapeHtml(theme.author.handle)})${theme.author.verified ? ' <span class="sttg-verified-star" aria-label="Проверенный автор">★</span>' : ''}
                        </button>
                        ${authorTgkHtml}
                        <button type="button" class="sttg-btn sttg-btn-ghost sttg-btn-xs" data-sttg-act="filter-author" data-author-id="${escapeHtml(theme.author.id)}" title="Показать все темы автора">
                            Все темы автора (${authorThemesCount})
                        </button>
                        <span class="sttg-detail-size">${escapeHtml(formatByteSize(theme.files?.sizeBytes || 0))}</span>
                    </div>

                    ${
                        seriesVariants.length > 1
                            ? `<div class="sttg-detail-variants">
                                <span class="sttg-meta-caption">Расцветки серии (${seriesVariants.length}):</span>
                                <div class="sttg-detail-variant-pills">
                                    ${seriesVariants
                                        .map(v => {
                                            const vc = sanitizeHexColor(v.series?.variantColor, '#c93b3b');
                                            const on = v.id === theme.id;
                                            return `<button type="button" class="sttg-variant-pill${on ? ' is-on' : ''}" data-sttg-act="open-detail" data-theme-id="${escapeHtml(v.id)}">
                                                <span class="sttg-swatch-dot" style="background:${vc};"></span>
                                                ${escapeHtml(v.series?.variantLabel || v.title)}
                                            </button>`;
                                        })
                                        .join('')}
                                </div>
                            </div>`
                            : ''
                    }

                    <p class="sttg-detail-desc">${escapeHtml(theme.description)}</p>

                    <div class="sttg-detail-specs">
                        <div class="sttg-spec-line">
                            <span class="sttg-meta-caption">Палитра</span>
                            <div class="sttg-palette-hex-list">
                                ${getThemePaletteEntries(theme)
                                    .map(e => {
                                        const c = sanitizeHexColor(e.hex, '#333333');
                                        const tip = e.isCustom ? `${e.label} · ${c}` : c;
                                        return `<span class="sttg-palette-swatch-dot${e.isCustom ? ' is-custom' : ''}" style="background:${c};" title="${escapeHtml(tip)}" aria-label="Цвет ${escapeHtml(tip)}"></span>`;
                                    })
                                    .join('')}
                            </div>
                        </div>
                        <div class="sttg-spec-line">
                            <span class="sttg-meta-caption">Особенности</span>
                            <div class="sttg-card-tags-row">
                                <span class="sttg-pill-tag">${isMin ? `${icoMinimalSheetSvg()}<span>Минималистичная</span>` : `${icoBrushDetailSvg()}<span>Детализированная</span>`}</span>
                                <span class="sttg-pill-tag">${theme.features?.animated ? `${icoSparkleAnimSvg()}<span>С анимациями</span>` : `${icoMoonCalmSvg()}<span>Без анимаций</span>`}</span>
                                <span class="sttg-pill-tag">${platform === 'desktop' ? icoDesktopSvg() : platform === 'mobile' ? icoMobileSvg() : icoDevicesBothSvg()}<span>${escapeHtml(platformLabel)}</span></span>
                                ${theme.features?.hasSplash ? `<span class="sttg-pill-tag">${icoSplashPlaySvg()}<span>С заставкой</span></span>` : ''}
                                ${(theme.tags || []).slice(0, 6).map(tag => `<span class="sttg-pill-tag">#${escapeHtml(tag)}</span>`).join('')}
                            </div>
                        </div>
                    </div>

                    ${detailWallpapersHtml}
                </div>
            </div>
        </div>
    </div>`;
}

/**
 * Рендерит левую колонку детального просмотра: вкладки «Превью / Заставка», сцена со стрелками,
 * счётчиком «2 / N», свайпом и зумом картинки поверх витрины, плюс лента миниатюр всех превью.
 */
function renderDetailMediaStageHtml(theme, media, mediaTab, mediaIndex, currentMedia) {
    const list = media.previews;
    const total = list.length;
    const kindLabel = currentMedia ? PREVIEW_KIND_LABELS[currentMedia.kind] || 'Превью' : '';
    const stageKind = mediaTab === 'splash' ? 'is-splash-stage is-desktop-stage' : currentMedia?.kind === 'mobile' ? 'is-mobile-stage' : 'is-desktop-stage';
    const alt = `${theme.title} — ${kindLabel || 'превью'}`;

    const tabsHtml = media.splash
        ? `<div class="sttg-media-tabs" role="tablist" aria-label="Что показать">
            ${total ? `<button type="button" role="tab" aria-selected="${mediaTab === 'previews'}" class="sttg-media-tab${mediaTab === 'previews' ? ' is-on' : ''}" data-sttg-act="set-detail-tab" data-tab="previews">${icoWallpaperFrameSvg()}<span>Превью</span> <span class="sttg-media-tab-count">${total}</span></button>` : ''}
            <button type="button" role="tab" aria-selected="${mediaTab === 'splash'}" class="sttg-media-tab${mediaTab === 'splash' ? ' is-on' : ''}" data-sttg-act="set-detail-tab" data-tab="splash">${icoSplashPlaySvg()}<span>Заставка${media.splash.type === 'video' ? ' ▶' : ''}</span></button>
        </div>`
        : '';

    const navHtml =
        mediaTab === 'previews' && total > 1
            ? `<button type="button" class="sttg-media-nav is-prev" data-sttg-act="detail-media-step" data-step="-1" aria-label="Предыдущее превью">‹</button>
               <button type="button" class="sttg-media-nav is-next" data-sttg-act="detail-media-step" data-step="1" aria-label="Следующее превью">›</button>
               <span class="sttg-media-counter" aria-live="polite">${mediaIndex + 1} / ${total}</span>`
            : '';

    const thumbsHtml =
        mediaTab === 'previews' && total > 1
            ? `<div class="sttg-media-thumbs" role="group" aria-label="Все превью темы">
                ${list
                    .map((p, i) => {
                        const lbl = PREVIEW_KIND_LABELS[p.kind] || 'Превью';
                        const inner =
                            p.type === 'video'
                                ? p.poster
                                    ? `${renderPreviewMediaHtml({ type: 'image', src: p.poster }, '')}<span class="sttg-thumb-play" aria-hidden="true">▶</span>`
                                    : '<span class="sttg-thumb-video" aria-hidden="true">▶</span>'
                                : renderPreviewMediaHtml(p, '');
                        return `<button type="button" class="sttg-media-thumb${i === mediaIndex ? ' is-on' : ''}${p.kind === 'mobile' ? ' is-mobile' : ''}" data-sttg-act="detail-media-go" data-index="${i}" aria-label="${escapeHtml(`${lbl} ${i + 1} из ${total}`)}" aria-pressed="${i === mediaIndex}">${inner}</button>`;
                    })
                    .join('')}
            </div>`
            : '';

    let stageContentHtml = `<div class="sttg-card-img-placeholder"><span>${escapeHtml(theme.title)}</span></div>`;
    if (currentMedia) {
        if (currentMedia.type === 'video') {
            stageContentHtml = renderPreviewMediaHtml(currentMedia, alt, { className: 'sttg-detail-img sttg-detail-video' });
        } else {
            stageContentHtml = `<button type="button" class="sttg-detail-zoom" data-sttg-act="zoom-image" data-theme-id="${escapeHtml(theme.id)}" data-media-src="${escapeHtml(currentMedia.src)}" data-frame="${currentMedia.kind === 'mobile' ? 'mobile' : 'desktop'}" title="Открыть на весь экран" aria-label="Открыть превью на весь экран">
                ${renderPreviewMediaHtml(currentMedia, alt, { className: 'sttg-detail-img' })}
                <span class="sttg-zoom-hint" aria-hidden="true">⤢ на весь экран</span>
            </button>`;
        }
    }

    return `<div class="sttg-detail-media-col">
        ${tabsHtml}
        <div class="sttg-detail-stage ${stageKind}" data-sttg-swipe="detail-media">
            ${stageContentHtml}
            ${currentMedia ? `<span class="sttg-media-kind">${escapeHtml(kindLabel)}${currentMedia.type === 'video' ? ' · видео' : ''}</span>` : ''}
            ${navHtml}
        </div>
        ${thumbsHtml}
    </div>`;
}

/**
 * Рендерит панель фильтров и сетку карточек для вкладок «Витрина» и «Новинки».
 */
export function renderBrowseTabHtml(catalog, state, isWhatsNewTab = false) {
    const allThemes = Array.isArray(catalog?.themes) ? catalog.themes : [];
    const filters = state.filters;
    const { styleFilters, styleLabels } = resolveCatalogCategories(catalog);
    const { colorFilters } = resolveCatalogColors(catalog);
    const statsAllowed = state?.settings?.statsEnabled !== false;
    const filtered = filterAndSortThemes(allThemes, filters, { onlyNew: isWhatsNewTab, styleLabels });
    const cards = groupThemesIntoCards(filtered, {
        allCatalogThemes: allThemes,
        expandSeries: filters.expandSeries,
        activeColor: filters.color,
        selectedVariantBySeries: state.selectedVariantBySeries,
    });

    const unreadCount = allThemes.filter(t => t.isNew && !state.seenIds.has(t.id)).length;
    const activeAuthor = filters.authorId !== 'all' ? (catalog?.authors || []).find(a => a.id === filters.authorId) : null;
    const visibleSortOptions = SORT_OPTIONS.filter(o => statsAllowed || o.id !== 'popular');
    const activeMobileFilterCount = [
        filters.sortBy && filters.sortBy !== 'newest',
        Boolean(filters.expandSeries),
        filters.color && filters.color !== 'all',
        filters.animMode && filters.animMode !== 'all',
        filters.designMode && filters.designMode !== 'all',
        filters.platformMode && filters.platformMode !== 'all',
        Boolean(filters.onlySplash),
        Boolean(activeAuthor),
    ].filter(Boolean).length;
    const mobileFiltersOpen = Boolean(state.mobileFiltersOpen);
    const globalFrame = state.globalPreviewFrame === 'mobile' ? 'mobile' : 'desktop';
    const hasAnyMobilePreview = allThemes.some(t => Boolean(pickThemeFramePreview(t, 'mobile')));

    return `
    ${
        isWhatsNewTab
            ? `<div class="sttg-section-intro sttg-whatsnew-bar">
                <div>
                    <span class="sttg-eyebrow">ЛЕНТА РЕЛИЗОВ</span>
                    <h2 class="sttg-section-h2">Свежие темы в каталоге ${unreadCount > 0 ? `<span class="sttg-unread-pill">+${unreadCount} новых</span>` : ''}</h2>
                </div>
                ${
                    unreadCount > 0
                        ? `<button type="button" class="sttg-btn sttg-btn-secondary-strong" data-sttg-act="mark-all-read">✓ Отметить все прочитанными</button>`
                        : `<span class="sttg-all-read-note">Все новинки просмотрены ✓</span>`
                }
            </div>`
            : ''
    }

    <section class="sttg-filters-panel${mobileFiltersOpen ? ' is-mobile-filters-open' : ''}" aria-label="Поиск и фильтры тем">
        <div class="sttg-search-row">
            <div class="sttg-search-box">
                <span class="sttg-search-icon" aria-hidden="true">${icoSearchSpiralSvg()}</span>
                <input type="search"
                       class="sttg-search-input"
                       id="sttgSearchInput"
                       placeholder="Поиск…"
                       value="${escapeHtml(filters.query)}"
                       autocomplete="off"
                       spellcheck="false"
                       aria-label="Поиск тем по названию, автору или серии" />
                <button type="button" class="sttg-search-clear" data-sttg-act="clear-search" title="Очистить поиск" aria-label="Очистить поиск"${filters.query ? '' : ' hidden'}>✕</button>
            </div>

            ${
                state.mode === 'st' && hasAnyMobilePreview
                    ? `<div class="sttg-global-frame-toggle" role="group" aria-label="Вид превью на карточках: ПК или Телефон">
                        <button type="button" class="sttg-global-frame-btn${globalFrame === 'desktop' ? ' is-on' : ''}" data-sttg-act="set-global-frame" data-frame="desktop" aria-pressed="${globalFrame === 'desktop' ? 'true' : 'false'}" title="Показать ПК-превью на всех карточках">${icoDesktopSvg()}<span>ПК</span></button>
                        <button type="button" class="sttg-global-frame-btn${globalFrame === 'mobile' ? ' is-on' : ''}" data-sttg-act="set-global-frame" data-frame="mobile" aria-pressed="${globalFrame === 'mobile' ? 'true' : 'false'}" title="Показать мобильные превью на карточках">${icoMobileSvg()}<span>Моб</span></button>
                    </div>`
                    : ''
            }

            <button type="button"
                    class="sttg-mobile-filters-toggle${mobileFiltersOpen ? ' is-open' : ''}${activeMobileFilterCount > 0 ? ' has-active' : ''}"
                    data-sttg-act="toggle-mobile-filters"
                    aria-expanded="${mobileFiltersOpen ? 'true' : 'false'}">
                <span class="sttg-mf-label">Фильтры</span>
                ${activeMobileFilterCount > 0 ? `<span class="sttg-mf-badge">${activeMobileFilterCount}</span>` : ''}
                <span class="sttg-mf-caret" aria-hidden="true">${mobileFiltersOpen ? '▴' : '▾'}</span>
            </button>

            <span class="sttg-search-row-sep" aria-hidden="true"></span>

            <div class="sttg-sort-bar" role="group" aria-label="Сортировка">
                <div class="sttg-sort-items">
                    <span class="sttg-filter-group-label">сортировка:</span>
                    ${visibleSortOptions
                        .map(o => {
                            const on = filters.sortBy === o.id;
                            return `<button type="button" class="sttg-sort-chip${on ? ' is-on' : ''}" data-sttg-act="set-sort" data-sort="${escapeHtml(o.id)}" aria-pressed="${on ? 'true' : 'false'}">${on ? '<span class="sttg-sort-ring" aria-hidden="true"></span>' : ''}<span>${escapeHtml(o.label)}</span></button>`;
                        })
                        .join('')}
                </div>
                <button type="button"
                        class="sttg-tog sttg-expand-toggle${filters.expandSeries ? ' is-on' : ''}"
                        data-sttg-act="toggle-expand-series"
                        aria-pressed="${filters.expandSeries ? 'true' : 'false'}"
                        title="Показать все перекрасы серии отдельными карточками">
                    <span class="sttg-tog-box" aria-hidden="true">${filters.expandSeries ? '<span class="sttg-tog-check">✓</span>' : ''}</span>
                    <span>развернуть перекрасы</span>
                </button>
            </div>
        </div>

        <div class="sttg-swatches-row" role="group" aria-label="Фильтр по цвету">
            <span class="sttg-filter-group-label">цвет:</span>
            ${colorFilters.map(c => {
                const on = filters.color === c.id;
                const swatch = c.isCustom ? sanitizeHexColor(c.hex, '#888888') : c.swatch;
                return `<button type="button"
                                class="sttg-color-btn${on ? ' is-on' : ''}${c.isCustom ? ' is-custom-color' : ''}"
                                data-sttg-act="set-color"
                                data-color="${escapeHtml(c.id)}"
                                title="${escapeHtml(c.isCustom ? `${c.label} · ${swatch}` : c.label)}"
                                aria-pressed="${on ? 'true' : 'false'}">
                    <span class="sttg-swatch-circle" style="background:${swatch};"></span>
                    <span class="sttg-color-name">${escapeHtml(c.label)}</span>
                </button>`;
            }).join('')}
        </div>

        <div class="sttg-chips-bar">
            <div class="sttg-feature-chips" role="group" aria-label="Анимации и оформление">
                <span class="sttg-filter-group-label">стиль:</span>
                <button type="button" class="sttg-filter-chip${filters.animMode === 'animated' ? ' is-on' : ''}" data-sttg-act="set-anim" data-anim="animated">${icoSparkleAnimSvg()}<span>с анимациями</span></button>
                <button type="button" class="sttg-filter-chip${filters.animMode === 'static' ? ' is-on' : ''}" data-sttg-act="set-anim" data-anim="static">${icoMoonCalmSvg()}<span>без анимаций</span></button>
                <button type="button" class="sttg-filter-chip${filters.designMode === 'minimal' ? ' is-on' : ''}" data-sttg-act="set-design" data-design="minimal">${icoMinimalSheetSvg()}<span>минималистичная</span></button>
                <button type="button" class="sttg-filter-chip${filters.designMode === 'detailed' ? ' is-on' : ''}" data-sttg-act="set-design" data-design="detailed">${icoBrushDetailSvg()}<span>детализированная</span></button>
            </div>

            <div class="sttg-feature-chips" role="group" aria-label="Устройство и заставка">
                <span class="sttg-filter-group-label">экран:</span>
                <button type="button" class="sttg-filter-chip${filters.platformMode === 'desktop' ? ' is-on' : ''}" data-sttg-act="set-platform" data-platform="desktop">${icoDesktopSvg()}<span>только ПК</span></button>
                <button type="button" class="sttg-filter-chip${filters.platformMode === 'mobile' ? ' is-on' : ''}" data-sttg-act="set-platform" data-platform="mobile">${icoMobileSvg()}<span>только телефон</span></button>
                <button type="button" class="sttg-filter-chip${filters.platformMode === 'both' ? ' is-on' : ''}" data-sttg-act="set-platform" data-platform="both">${icoDevicesBothSvg()}<span>ПК + телефон</span></button>
                <button type="button" class="sttg-filter-chip${filters.onlySplash ? ' is-on' : ''}" data-sttg-act="toggle-splash">${icoSplashPlaySvg()}<span>с заставкой</span></button>
            </div>
        </div>

        ${
            activeAuthor || filters.color !== 'all' || filters.animMode !== 'all' || filters.designMode !== 'all' || filters.platformMode !== 'all' || filters.onlySplash || filters.query
                ? `<div class="sttg-active-filters-strip">
                    <span class="sttg-results-count">Найдено: <strong>${cards.length}</strong> ${cards.length === 1 ? 'карточка' : 'карточек'} (тем: ${filtered.length})</span>
                    ${activeAuthor ? `<span class="sttg-active-author-pill">Автор: ${escapeHtml(activeAuthor.handle)} <button type="button" data-sttg-act="clear-author" aria-label="Сбросить автора">✕</button></span>` : ''}
                    <button type="button" class="sttg-reset-link" data-sttg-act="reset-filters">Сбросить все фильтры</button>
                </div>`
                : ''
        }
    </section>

    <div class="sttg-sketch-divider" aria-hidden="true"></div>

    ${
        cards.length > 0
            ? `<div class="sttg-cards-grid">
                ${cards.map((card, idx) => renderThemeCardHtml(card, state, styleLabels, { eager: idx < 6 })).join('')}
            </div>`
            : `<div class="sttg-empty-box">
                <div class="sttg-empty-icon">${icoSearchSpiralSvg()}</div>
                <h3>Ничего не нашлось под выбранные фильтры</h3>
                <p>Попробуй сбросить фильтр цвета или категории стиля.</p>
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="reset-filters">Сбросить фильтры</button>
            </div>`
    }`;
}

export const CATALOG_PRESET_URLS = {
    githubPages: 'https://sloppyvrush.github.io/SillyTavern-Themateka/catalog.json',
    githubPagesSite: 'https://sloppyvrush.github.io/SillyTavern-Themateka/site/catalog.json',
    githubRaw: 'https://raw.githubusercontent.com/sloppyvrush/SillyTavern-Themateka/main/site/catalog.json',
};

/**
 * Определяет активный пресет источника каталога по сохранённым URL.
 * @param {string} [primaryUrl]
 * @returns {'local' | 'github_pages' | 'github_raw' | 'custom'}
 */
export function detectCatalogUrlPreset(primaryUrl = '') {
    const clean = String(primaryUrl || '').trim();
    if (!clean) return 'local';
    if (clean === CATALOG_PRESET_URLS.githubPages || clean === CATALOG_PRESET_URLS.githubPagesSite) {
        return 'github_pages';
    }
    if (clean === CATALOG_PRESET_URLS.githubRaw) {
        return 'github_raw';
    }
    return 'custom';
}

/**
 * Панель настроек витрины: поведение и уведомления, оформление, источник каталога.
 */
export function renderSettingsPanelHtml(settings = {}, skin = 'sketch', installWallpapers = true) {
    const autoUpdateOn = settings.autoUpdateThemes !== false;
    const animOn = settings.animations !== false;
    const soundOn = settings.applySound !== false;
    const statsOn = settings.statsEnabled !== false;
    const wpOn = installWallpapers !== false;
    const notifyMode = ['all', 'subscribed', 'off'].includes(settings.notifyMode) ? settings.notifyMode : 'off';
    const primaryUrl = sanitizeUrl(settings.primaryCatalogUrl || '', { allowLocalHttp: true });
    const fallbackUrl = sanitizeUrl(settings.fallbackCatalogUrl || '', { allowLocalHttp: true });
    const activePreset = detectCatalogUrlPreset(settings.primaryCatalogUrl || '');

    const switchRow = (id, settingAttr, on, label, hint = '') => `
        <div class="sttg-setting-row">
            <label class="sttg-setting-text" for="${escapeHtml(id)}">
                <span class="sttg-set-label">${escapeHtml(label)}</span>
                ${hint ? `<span class="sttg-set-hint">${escapeHtml(hint)}</span>` : ''}
            </label>
            <label class="sttg-switch">
                <input id="${escapeHtml(id)}" type="checkbox" role="switch" class="sttg-switch-input" ${settingAttr} ${on ? 'checked' : ''} />
                <span class="sttg-switch-track" aria-hidden="true"></span>
            </label>
        </div>`;

    return `
    <div class="sttg-source-panel sttg-settings-panel" role="region" aria-label="Настройки Тематеки">
        <div class="sttg-source-head">
            <div>
                <h3 class="sttg-settings-title">Настройки Тематеки</h3>
                <p class="sttg-settings-sub">Оформление, поведение и источник каталога тем.</p>
            </div>
            <button type="button" class="sttg-icon-close" data-sttg-act="toggle-source-panel" aria-label="Закрыть настройки">${icoSketchCloseSvg()}</button>
        </div>
        <div class="sttg-settings-grid">
            <div class="sttg-settings-col">
                <h4 class="sttg-settings-col-title">Поведение и уведомления</h4>
                ${switchRow('sttgSetAutoUpdate', 'data-sttg-setting="autoUpdateThemes"', autoUpdateOn, 'Автообновление скачанных тем', 'Тихо обновлять установленные темы при выходе апдейтов')}
                ${switchRow('sttgSetSound', 'data-sttg-setting="applySound"', soundOn, 'Звук при смене темы', 'Тихий перезвон после применения')}
                ${switchRow('sttgSetStats', 'data-sttg-setting="statsEnabled"', statsOn, 'Счётчики лайков и скачиваний', 'Анонимная статистика на карточках и в деталях')}
                ${switchRow('sttgSetAnim', 'data-sttg-setting="animations"', animOn, 'Анимации витрины', 'Рисовашки, подлёты карточек и плавные переходы')}
                ${switchRow('sttgSetWp', 'data-sttg-opt="install-wallpapers"', wpOn, 'Парные обои по умолчанию', 'Ставить обои вместе с темой')}
                <div class="sttg-setting-row">
                    <label class="sttg-setting-text" for="sttgNotifyMode">
                        <span class="sttg-set-label">Уведомления о новинках</span>
                        <span class="sttg-set-hint">Кого показывать как новые релизы</span>
                    </label>
                    <select id="sttgNotifyMode" class="sttg-select" data-sttg-setting="notifyMode" aria-label="Уведомления о новинках">
                        <option value="all"${notifyMode === 'all' ? ' selected' : ''}>Все новинки</option>
                        <option value="subscribed"${notifyMode === 'subscribed' ? ' selected' : ''}>Только авторы</option>
                        <option value="off"${notifyMode === 'off' ? ' selected' : ''}>Выключены</option>
                    </select>
                </div>
                <div class="sttg-setting-row">
                    <span class="sttg-setting-text">
                        <span class="sttg-set-label">Дизайн витрины</span>
                    </span>
                    <div class="sttg-skin-switcher" role="group" aria-label="Дизайн витрины">
                        <button type="button" class="sttg-skin-btn${skin === 'sketch' ? ' is-active' : ''}" data-sttg-act="set-skin" data-skin="sketch" aria-pressed="${skin === 'sketch' ? 'true' : 'false'}">${icoEditPenSvg()}<span>Скетчбук</span></button>
                        <button type="button" class="sttg-skin-btn${skin === 'bloom' ? ' is-active' : ''}" data-sttg-act="set-skin" data-skin="bloom" aria-pressed="${skin === 'bloom' ? 'true' : 'false'}">${icoFolderSvg()}<span>Картотека</span></button>
                    </div>
                </div>
            </div>
            <div class="sttg-settings-col">
                <h4 class="sttg-settings-col-title">Источник каталога</h4>
                <div class="sttg-chip-picker" role="group" aria-label="Пресеты источника каталога">
                    <button type="button" class="sttg-filter-chip${activePreset === 'github_pages' ? ' is-on' : ''}" data-sttg-act="apply-url-preset" data-preset="github_pages">GitHub Pages</button>
                    <button type="button" class="sttg-filter-chip${activePreset === 'github_raw' ? ' is-on' : ''}" data-sttg-act="apply-url-preset" data-preset="github_raw">GitHub Raw</button>
                    <button type="button" class="sttg-filter-chip${activePreset === 'local' ? ' is-on' : ''}" data-sttg-act="apply-url-preset" data-preset="local">Локальный</button>
                </div>
                <div class="sttg-form-group">
                    <label class="sttg-label" for="sttgPrimaryUrl">Основной URL каталога</label>
                    <input id="sttgPrimaryUrl" class="sttg-input" type="url" placeholder="https://.../catalog.json (пусто — локальный)" data-sttg-setting="primaryCatalogUrl" value="${escapeHtml(primaryUrl)}" />
                </div>
                <div class="sttg-form-group">
                    <label class="sttg-label" for="sttgFallbackUrl">Резервный URL каталога</label>
                    <input id="sttgFallbackUrl" class="sttg-input" type="url" placeholder="https://.../catalog.json" data-sttg-setting="fallbackCatalogUrl" value="${escapeHtml(fallbackUrl)}" />
                </div>
                <div class="sttg-source-actions">
                    <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="reload-catalog">${icoRefreshSvg()}<span>Сохранить и обновить</span></button>
                    <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="mark-all-read">Отметить новинки прочитанными</button>
                </div>
            </div>
        </div>
    </div>`;
}

/** @deprecated оставлено для совместимости: теперь это панель настроек. */
export function renderSourcePopoverHtml(settings) {
    return renderSettingsPanelHtml(settings, settings?.skin === 'bloom' ? 'bloom' : 'sketch', settings?.installWallpapersByDefault !== false);
}

/**
 * Рендерит всю оболочку Витрины (Шапка + Переключатель скинов Скетчбук / Bloom + Вкладки-папки + Контент + Детальная модалка).
 */
export function renderFullShowcaseHtml(catalog, state) {
    const skin = state.skin === 'bloom' ? 'bloom' : 'sketch';
    // «Предложить тему» живёт только в боте: вкладки отправки в расширении больше нет
    const tab = state.activeTab && state.activeTab !== 'submit' ? state.activeTab : 'showcase';
    const allThemes = Array.isArray(catalog?.themes) ? catalog.themes : [];
    const unreadCount = allThemes.filter(t => t.isNew && !state.seenIds.has(t.id)).length;
    const localThemeNames = Array.isArray(state.stThemeNamesList) ? state.stThemeNamesList : [];
    const installedCatalogCount = allThemes.filter(
        t => Boolean(state.installedMap?.[t.id]) && (!localThemeNames.length || localThemeNames.includes(t.stThemeName) || state.activeStThemeName === t.stThemeName)
    ).length;
    const installedCount = installedCatalogCount + (Array.isArray(state.localThemes) ? state.localThemes.length : 0);
    const wallpapersCount = Array.isArray(state.stBackgroundsList) ? state.stBackgroundsList.length : 0;
    const authorsCount = Array.isArray(catalog?.authors) ? catalog.authors.length : 0;
    const chatInfo = state.chatInfo || { isOpenChat: Boolean(state.activeChatKey), chatKey: String(state.activeChatKey || ''), characterKey: '', characterName: '' };
    const activeBinding = chatInfo.isOpenChat
        ? (state.chatBindings?.[chatInfo.chatKey] || (chatInfo.characterKey && state.chatBindings?.[chatInfo.characterKey]) || null)
        : null;
    const cleanChatQuickLabel = activeBinding?.stThemeName
        ? `Привязана: ${activeBinding.stThemeName}`
        : 'Тема для чата';
    const cleanChatQuickTitle = activeBinding?.stThemeName
        ? `Привязана тема «${activeBinding.stThemeName}» к чату «${chatInfo.characterName || 'чат'}»`
        : 'Привязать тему и обои к текущему чату';

    let tabBodyHtml = '';
    if (tab === 'whatsnew') {
        tabBodyHtml = renderBrowseTabHtml(catalog, state, true);
    } else if (tab === 'authors') {
        tabBodyHtml = renderAuthorsTabHtml(catalog, state.subscribedAuthors);
    } else if (tab === 'installed') {
        tabBodyHtml = renderInstalledTabHtml(catalog, state);
    } else if (tab === 'wallpapers') {
        tabBodyHtml = renderWallpapersTabHtml(catalog, state);
    } else {
        tabBodyHtml = renderBrowseTabHtml(catalog, state, false);
    }

    const detailTheme = state.detailThemeId ? allThemes.find(t => t.id === state.detailThemeId) : null;
    const { styleLabels } = resolveCatalogCategories(catalog);

    return `
    <div class="sttg-shell" data-sttg-skin="${skin}" data-sttg-mode="${escapeHtml(state.mode)}" data-sttg-anim="${state.settings?.animations === false ? 'off' : 'on'}">
        ${
            state.mode === 'st'
                ? `<div class="sttg-float-close">
                    <button type="button" class="sttg-close-float" data-sttg-act="close-showcase" title="Закрыть витрину (Esc)" aria-label="Закрыть витрину">${icoSketchCloseSvg()}</button>
                </div>`
                : ''
        }
        <header class="sttg-header">
            ${skin === 'bloom' ? renderBloomDecorHtml() : '<div class="sttg-sketch-decor" aria-hidden="true"></div>'}

            <div class="sttg-header-top">
                <div class="sttg-brand">
                    <div class="sttg-brand-title-row">
                        <span class="sttg-logo-word">Тематека</span>
                    </div>
                    <div class="sttg-brand-sub">
                        <span class="sttg-brand-journal">витрина авторских тем для таверны</span>
                        <span class="sttg-hand-note">темы · обои · заставки</span>
                    </div>
                </div>

                <div class="sttg-header-controls">

                    ${
                        state.mode === 'st'
                            ? `<button type="button" class="sttg-icon-btn sttg-settings-btn${state.sourcePanelOpen ? ' is-on' : ''}" data-sttg-act="toggle-source-panel" title="Настройки витрины" aria-label="Настройки витрины">${icoSketchSettingsSvg()}</button>
                               <button type="button" class="sttg-icon-btn sttg-close-modal-btn" data-sttg-act="close-showcase" title="Закрыть витрину (Esc)" aria-label="Закрыть витрину">${icoSketchCloseSvg()}</button>`
                            : `<a class="sttg-btn sttg-btn-ghost" href="${escapeHtml(sanitizeUrl(catalog?.repoUrl || '', { allowLocalHttp: false }) || '#')}" target="_blank" rel="noopener noreferrer">GitHub расширения ↗</a>`
                    }
                </div>
            </div>

            ${state.mode === 'st' && state.sourcePanelOpen ? renderSettingsPanelHtml(state.settings, skin, state.installWallpapers) : ''}
            ${state.mode === 'st' && state.chatPanelOpen ? renderChatBindingPanelHtml(catalog, state) : ''}

            <nav class="sttg-tabs-nav" role="tablist" aria-label="Разделы витрины">
                <button type="button" role="tab" aria-selected="${tab === 'showcase'}" class="sttg-tab sttg-tab-1${tab === 'showcase' ? ' is-active' : ''}" data-sttg-act="switch-tab" data-tab="showcase">
                    <span class="sttg-tab-label">Витрина</span>
                    <span class="sttg-tab-count">${allThemes.length}</span>
                </button>
                <button type="button" role="tab" aria-selected="${tab === 'whatsnew'}" class="sttg-tab sttg-tab-2${tab === 'whatsnew' ? ' is-active' : ''}" data-sttg-act="switch-tab" data-tab="whatsnew">
                    <span class="sttg-tab-label">Новинки</span>
                    ${unreadCount > 0 ? `<span class="sttg-tab-badge-new">+${unreadCount}</span>` : ''}
                </button>
                <button type="button" role="tab" aria-selected="${tab === 'authors'}" class="sttg-tab sttg-tab-3${tab === 'authors' ? ' is-active' : ''}" data-sttg-act="switch-tab" data-tab="authors">
                    <span class="sttg-tab-label">Авторы</span>
                    <span class="sttg-tab-count">${authorsCount}</span>
                </button>
                ${
                    state.mode === 'st'
                        ? `<button type="button" role="tab" aria-selected="${tab === 'installed'}" class="sttg-tab sttg-tab-4${tab === 'installed' ? ' is-active' : ''}" data-sttg-act="switch-tab" data-tab="installed">
                            <span class="sttg-tab-label">Мои темы</span>
                            <span class="sttg-tab-count">${installedCount}</span>
                        </button>
                        <button type="button" role="tab" aria-selected="${tab === 'wallpapers'}" class="sttg-tab sttg-tab-5${tab === 'wallpapers' ? ' is-active' : ''}" data-sttg-act="switch-tab" data-tab="wallpapers">
                            <span class="sttg-tab-label">Мои обои</span>
                            <span class="sttg-tab-count">${wallpapersCount}</span>
                        </button>
                        <div class="sttg-tabs-quick">
                            <button type="button" class="sttg-quick-btn sttg-quick-chat${activeBinding ? ' is-bound' : ''}${state.chatPanelOpen ? ' is-on' : ''}" data-sttg-act="toggle-chat-panel" title="${escapeHtml(cleanChatQuickTitle)}">${icoBookmarkPinSvg()}<span>${escapeHtml(cleanChatQuickLabel)}</span></button>
                        </div>`
                        : ''
                }
            </nav>
        </header>

        <main class="sttg-main-sheet">
            ${state.statusBanner ? `<div class="sttg-status-toast sttg-status-${['info', 'success', 'error'].includes(state.statusBanner.kind) ? state.statusBanner.kind : 'info'}" role="status" aria-live="polite">${escapeHtml(state.statusBanner.text)}</div>` : ''}
            ${tabBodyHtml}
            <footer class="sttg-footer-bar">
                <span class="sttg-footer-brand">Тематека · Themateka</span>
                <div class="sttg-footer-links">
                    <a class="sttg-footer-link" href="${escapeHtml(sanitizeUrl(catalog?.siteSubmitUrl || SITE_SUBMIT_URL, { allowLocalHttp: false }) || SITE_SUBMIT_URL)}" target="_blank" rel="noopener noreferrer" title="Предложить свою тему">Предложить тему ↗</a>
                    <a class="sttg-footer-link" href="${escapeHtml(sanitizeUrl(catalog?.botUrl || SLOPPY_HELPER_BOT_URL, { allowLocalHttp: false }) || SLOPPY_HELPER_BOT_URL)}" target="_blank" rel="noopener noreferrer" title="Сообщить об ошибке через бота">Баг-репорт ↗</a>
                    <a class="sttg-footer-link" href="${escapeHtml(SLOPPY_CHANNEL_URL)}" target="_blank" rel="noopener noreferrer" title="Канал Слоппи">Слоппи ↗</a>
                    <a class="sttg-footer-link" href="${escapeHtml(sanitizeUrl(catalog?.repoUrl || 'https://github.com/sloppyvrush/SillyTavern-Themateka', { allowLocalHttp: false }) || 'https://github.com/sloppyvrush/SillyTavern-Themateka')}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
                </div>
            </footer>
        </main>

        ${detailTheme ? renderDetailDrawerHtml(detailTheme, allThemes, state, styleLabels) : ''}
    </div>`;
}
