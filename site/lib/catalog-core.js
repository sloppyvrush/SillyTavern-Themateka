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
} from './security.js';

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
    { id: 'newest', label: 'Сначала новые' },
    { id: 'popular', label: 'Популярные (скачивания)' },
    { id: 'loved', label: 'Любимые (лайки)' },
    { id: 'series', label: 'По сериям' },
    { id: 'author', label: 'По авторам' },
    { id: 'title', label: 'По названию' },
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
 * Рендерит безопасную кнопку-ссылку на ТГ-канал («✈ ТГК ↗») или внешний канал автора («✈ Канал ↗»).
 * @param {unknown} rawUrl
 * @param {unknown} [channelTitle]
 * @returns {string}
 */
export function renderCreatorChannelLinkHtml(rawUrl, channelTitle = '') {
    const safeUrl = normalizeCreatorUrl(rawUrl);
    if (!safeUrl) return '';
    const isTg = isTelegramUrl(safeUrl);
    const chTitle = extractTelegramChannelTitle(safeUrl, channelTitle);
    const label = isTg ? '✈ ТГК ↗' : '✈ Канал ↗';
    const titleText = isTg
        ? (chTitle ? `Открыть Telegram-канал @${chTitle.replace(/^@/, '')}` : 'Открыть Telegram-канал автора')
        : 'Открыть канал автора';
    return `<a class="sttg-tgk-link" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" data-sttg-external-link="1" title="${escapeHtml(titleText)}">${label}</a>`;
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

/**
 * Создаёт дефолтный объект фильтров витрины.
 */
export function createDefaultFilters() {
    return {
        query: '',
        color: 'all',
        style: 'all',
        animMode: 'all', // 'all' | 'animated' | 'static'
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

    const sortBy = filters?.sortBy || 'newest';
    return filtered.sort((a, b) => {
        if (sortBy === 'title') {
            const cmp = String(a.title || '').localeCompare(String(b.title || ''), 'ru');
            if (cmp !== 0) return cmp;
        }
        if (sortBy === 'author') {
            const cmp = String(a.author?.name || '').localeCompare(String(b.author?.name || ''), 'ru');
            if (cmp !== 0) return cmp;
        }
        if (sortBy === 'series') {
            const sa = a.series?.title || a.title || '';
            const sb = b.series?.title || b.title || '';
            const cmp = sa.localeCompare(sb, 'ru');
            if (cmp !== 0) return cmp;
            return (a.series?.order || 0) - (b.series?.order || 0);
        }
        if (sortBy === 'popular' || sortBy === 'loved') {
            const key = sortBy === 'popular' ? 'downloads' : 'likes';
            const diff = (Number(b.stats?.[key]) || 0) - (Number(a.stats?.[key]) || 0);
            if (diff !== 0) return diff;
        }
        // newest по умолчанию
        const da = Date.parse(a.publishedAt || '') || 0;
        const db = Date.parse(b.publishedAt || '') || 0;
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
export function renderThemeCardHtml(card, state, styleLabels = STYLE_LABELS) {
    const theme = card.activeTheme;
    const frame = state.cardFrameMap[card.cardKey] === 'mobile' && theme.files?.previewMobile ? 'mobile' : 'desktop';
    const previewSrc = frame === 'mobile' && theme.files?.previewMobile ? theme.files.previewMobile : theme.files?.previewDesktop;
    const safePreview = sanitizeUrl(previewSrc || '', { allowLocalHttp: true, allowDataImage: true });

    const accent = sanitizeHexColor(theme.series?.variantColor || theme.palette?.[2], '#eb5e91');
    const isActiveInSt = state.mode === 'st' && state.activeStThemeName && state.activeStThemeName === theme.stThemeName;
    const installedEntry = state.installedMap[theme.id];
    const isInstalled = Boolean(isActiveInSt || installedEntry);
    const hasUpdate = Boolean(installedEntry && compareVersions(theme.version, installedEntry.version) > 0);
    const isUnreadNew = Boolean(theme.isNew && !state.seenIds.has(theme.id));

    const displayTitle = card.kind === 'series' ? (card.seriesTitle || theme.title) : theme.title;
    const firstStyleLabel = styleLabels[theme.styles?.[0]] || STYLE_LABELS[theme.styles?.[0]] || 'ТЕМА ST';
    const folderEarLabel = card.kind === 'series'
        ? `СЕРИЯ · ${card.variants.length} ЦВЕТОВ`
        : (theme.isDemoCreator ? 'ДЕМО АВТОРА' : firstStyleLabel.toUpperCase());

    const variantsHtml =
        card.kind === 'series' && card.variants.length > 1
            ? `<div class="sttg-series-bar" role="group" aria-label="Расцветки серии">
                <span class="sttg-series-label">${escapeHtml(theme.series?.variantLabel || '')}</span>
                <div class="sttg-series-dots">
                    ${card.variants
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
                                style="--dot-color: ${dotColor};"></button>`;
                        })
                        .join('')}
                </div>
            </div>`
            : '';

    const paletteDotsHtml = (theme.palette || [])
        .slice(0, 5)
        .map(hex => {
            const c = sanitizeHexColor(hex, '#444444');
            return `<span class="sttg-pal-dot" title="${escapeHtml(c)}" style="background:${c};"></span>`;
        })
        .join('');

    let primaryBtnHtml = '';
    if (state.mode === 'web') {
        const safeJsonHref = sanitizeUrl(theme.files?.themeJson || '', { allowLocalHttp: true });
        primaryBtnHtml = safeJsonHref
            ? `<a class="sttg-btn sttg-btn-primary" href="${escapeHtml(safeJsonHref)}" download="${escapeHtml(theme.stThemeName || theme.slug)}.json">Скачать JSON</a>`
            : `<button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}">Открыть</button>`;
    } else if (isActiveInSt && !hasUpdate) {
        primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-active" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(theme.id)}">✓ Активна</button>`;
    } else if (hasUpdate) {
        primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-update" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}" data-force="1">Обновить v${escapeHtml(theme.version)}</button>`;
    } else if (isInstalled) {
        primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-secondary-strong" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(theme.id)}">Применить</button>`;
    } else {
        primaryBtnHtml = `<button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}">Установить</button>`;
    }

    const badges = [];
    if (theme.isNew) {
        badges.push(`<span class="sttg-badge sttg-badge-new">${isUnreadNew ? '● NEW' : 'NEW'}</span>`);
    }
    if (theme.isDemoCreator) {
        badges.push(`<span class="sttg-badge sttg-badge-demo">Демо креатора</span>`);
    }
    if (theme.features?.animated) {
        badges.push(`<span class="sttg-badge sttg-badge-anim">⚡ Анимации</span>`);
    } else {
        badges.push(`<span class="sttg-badge sttg-badge-static">🧘 Без анимаций</span>`);
    }
    if (theme.features?.hasSplash) {
        badges.push(`<span class="sttg-badge sttg-badge-splash">🎬 Заставка</span>`);
    }

    const stylePills = (theme.styles || [])
        .slice(0, 2)
        .map(s => `<span class="sttg-pill-tag">${escapeHtml(styleLabels[s] || STYLE_LABELS[s] || s)}</span>`)
        .join('');
    const authorTgkHtml = renderCreatorChannelLinkHtml(theme.author?.url, theme.author?.channelTitle);

    return `
    <article class="sttg-card${isActiveInSt ? ' is-active-theme' : ''}${card.kind === 'series' ? ' is-series-card' : ''}"
             data-card-key="${escapeHtml(card.cardKey)}"
             data-theme-id="${escapeHtml(theme.id)}"
             style="--sttg-card-accent: ${accent};">
        <div class="sttg-card-folder-ear">
            <span class="sttg-ear-code">${escapeHtml(folderEarLabel)}</span>
        </div>
        <div class="sttg-card-sheet">
            <div class="sttg-card-media ${frame === 'mobile' ? 'is-mobile-frame' : 'is-desktop-frame'}">
                <div class="sttg-card-media-click" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}" role="button" tabindex="0" aria-label="Подробнее о теме ${escapeHtml(theme.title)}">
                    ${
                        safePreview
                            ? `<img class="sttg-card-img" src="${escapeHtml(safePreview)}" alt="${escapeHtml(theme.title)}" loading="lazy" />`
                            : `<div class="sttg-card-img-placeholder"><span>${escapeHtml(theme.title)}</span></div>`
                    }
                </div>
                <div class="sttg-card-badges-top">
                    ${badges.join('')}
                </div>
                ${
                    theme.files?.previewMobile
                        ? `<div class="sttg-frame-toggle" role="group" aria-label="Переключатель превью ПК и Телефон">
                            <button type="button" class="sttg-frame-btn${frame === 'desktop' ? ' is-on' : ''}" data-sttg-act="set-frame" data-card-key="${escapeHtml(card.cardKey)}" data-frame="desktop" title="Превью ПК">🖥 ПК</button>
                            <button type="button" class="sttg-frame-btn${frame === 'mobile' ? ' is-on' : ''}" data-sttg-act="set-frame" data-card-key="${escapeHtml(card.cardKey)}" data-frame="mobile" title="Превью телефона">📱 Моб</button>
                        </div>`
                        : ''
                }
            </div>

            <div class="sttg-card-body">
                ${variantsHtml}

                <div class="sttg-card-head-row">
                    <h3 class="sttg-card-title" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}">${escapeHtml(displayTitle)}</h3>
                    <div class="sttg-card-author-group">
                        <button type="button" class="sttg-author-chip" data-sttg-act="filter-author" data-author-id="${escapeHtml(theme.author.id)}" title="Показать все темы автора">
                            ${escapeHtml(theme.author.handle)}${theme.author.verified ? ' <span class="sttg-verified-star" aria-label="Проверенный автор">★</span>' : ''}
                        </button>
                        ${authorTgkHtml}
                    </div>
                </div>

                <p class="sttg-card-desc">${escapeHtml(theme.description)}</p>

                <div class="sttg-card-ledger-row">
                    <div class="sttg-palette-group" aria-label="Палитра темы">
                        <span class="sttg-meta-caption">ПАЛИТРА</span>
                        <div class="sttg-palette-dots">${paletteDotsHtml}</div>
                    </div>
                    ${
                        theme.stats
                            ? `<div class="sttg-stats-group">
                        <button type="button" class="sttg-like-btn${theme.stats.liked ? ' is-liked' : ''}" data-sttg-act="like" data-theme-id="${escapeHtml(theme.id)}" aria-pressed="${theme.stats.liked ? 'true' : 'false'}" title="${theme.stats.liked ? 'Убрать лайк' : 'Нравится'}">♥ <span>${escapeHtml(formatCount(theme.stats.likes))}</span></button>
                        <span class="sttg-dl-count" title="Скачиваний">⬇ ${escapeHtml(formatCount(theme.stats.downloads))}</span>
                    </div>`
                            : ''
                    }
                    <div class="sttg-size-group">
                        <span class="sttg-meta-caption">ПАКЕТ</span>
                        <span class="sttg-meta-val">${escapeHtml(formatByteSize(theme.files?.sizeBytes || 0))}</span>
                    </div>
                </div>

                <div class="sttg-card-tags-row">
                    ${stylePills}
                    ${theme.features?.hasMobile ? '<span class="sttg-pill-tag">ПК + Моб</span>' : ''}
                </div>

                <div class="sttg-card-actions">
                    <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="open-detail" data-theme-id="${escapeHtml(theme.id)}">Предпросмотр</button>
                    ${primaryBtnHtml}
                </div>
            </div>
        </div>
    </article>`;
}

/**
 * Рендерит вкладку «Авторы» (карточки креаторов + фильтр по автору + подписка на новинки автора).
 */
export function renderAuthorsTabHtml(catalog, subscribedAuthorsSet) {
    const authors = Array.isArray(catalog?.authors) ? catalog.authors : [];
    const themes = Array.isArray(catalog?.themes) ? catalog.themes : [];

    return `
    <div class="sttg-section-intro">
        <div>
            <span class="sttg-eyebrow">КАТАЛОГ КРЕАТОРОВ</span>
            <h2 class="sttg-section-h2">Авторы тем</h2>
        </div>
        <p class="sttg-section-note">Нажми на карточку автора, чтобы отфильтровать витрину по его работам, или подпишись на уведомления о новых релизах.</p>
    </div>
    <div class="sttg-authors-grid">
        ${authors
            .map(a => {
                const authorThemes = themes.filter(t => t.author?.id === a.id);
                const seriesSet = new Set(authorThemes.map(t => t.series?.id).filter(Boolean));
                const isSub = subscribedAuthorsSet.has(a.id);
                const accent = sanitizeHexColor(a.accentColor, '#eb5e91');
                const initial = String(a.name || 'A').trim().charAt(0).toUpperCase();
                const authorTgkHtml = renderCreatorChannelLinkHtml(a.url, a.channelTitle);

                return `
                <article class="sttg-author-card" style="--sttg-card-accent: ${accent};">
                    <div class="sttg-card-folder-ear">
                        <span class="sttg-ear-code">${escapeHtml(a.isDemo ? 'ДЕМО ПРОФИЛЬ' : 'АВТОР ВИТРИНЫ')}</span>
                        <span class="sttg-ear-count">${authorThemes.length} ТЕМ</span>
                    </div>
                    <div class="sttg-card-sheet sttg-author-sheet">
                        <div class="sttg-author-top">
                            <div class="sttg-author-avatar" style="background:${accent};">${escapeHtml(initial)}</div>
                            <div class="sttg-author-titles">
                                <div class="sttg-author-name-row">
                                    <h3>${escapeHtml(a.name)}</h3>
                                    ${a.verified ? '<span class="sttg-verified-pill">★ Verified</span>' : ''}
                                    ${a.isDemo ? '<span class="sttg-badge sttg-badge-demo">Демо креатора</span>' : ''}
                                </div>
                                <div class="sttg-author-handle-row">
                                    <button type="button" class="sttg-author-chip" data-sttg-act="filter-author" data-author-id="${escapeHtml(a.id)}" title="Показать все темы автора">
                                        ${escapeHtml(a.handle)}${a.verified ? ' <span class="sttg-verified-star" aria-label="Проверенный автор">★</span>' : ''}
                                    </button>
                                    ${authorTgkHtml}
                                </div>
                                ${a.role ? `<div class="sttg-author-handle">${escapeHtml(a.role)}</div>` : ''}
                            </div>
                        </div>
                        <p class="sttg-author-bio">${escapeHtml(a.bio || 'Автор оформлений для SillyTavern.')}</p>
                        <div class="sttg-author-stats">
                            <span>Тем в каталоге: <strong>${authorThemes.length}</strong></span>
                            ${seriesSet.size ? `<span>Серий: <strong>${seriesSet.size}</strong></span>` : ''}
                        </div>
                        <div class="sttg-card-actions">
                            <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="filter-author" data-author-id="${escapeHtml(a.id)}" title="Показать все темы автора">Смотреть темы (${authorThemes.length})</button>
                            <button type="button" class="sttg-btn ${isSub ? 'sttg-btn-active' : 'sttg-btn-ghost'}" data-sttg-act="toggle-sub-author" data-author-id="${escapeHtml(a.id)}">
                                ${isSub ? '🔔 Подписка активна' : '🔕 Подписаться'}
                            </button>
                        </div>
                    </div>
                </article>`;
            })
            .join('')}
    </div>`;
}

/**
 * Рендерит вкладку «Установленные» (без лишних технических галочек модулей — всё работает автоматически).
 */
export function renderInstalledTabHtml(catalog, state) {
    const themes = Array.isArray(catalog?.themes) ? catalog.themes : [];
    const installedThemes = themes.filter(t => Boolean(state.installedMap[t.id]));

    if (installedThemes.length === 0) {
        return `
        <div class="sttg-empty-box">
            <div class="sttg-empty-icon">🗂</div>
            <h3>Пока нет установленных тем из витрины</h3>
            <p>Открой вкладку «Витрина» и установи любую тему в один клик — здесь появятся её статус и обновления.</p>
            <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="switch-tab" data-tab="showcase">Перейти в Витрину</button>
        </div>`;
    }

    return `
    <div class="sttg-section-intro">
        <div>
            <span class="sttg-eyebrow">МОЯ КОЛЛЕКЦИЯ</span>
            <h2 class="sttg-section-h2">Установленные темы (${installedThemes.length})</h2>
        </div>
        <p class="sttg-section-note">Переключай установленные темы одним кликом и проверяй выход свежих версий в каталоге.</p>
    </div>
    <div class="sttg-installed-list">
        ${installedThemes
            .map(t => {
                const inst = state.installedMap[t.id];
                const isActive = state.activeStThemeName === t.stThemeName;
                const hasUpdate = inst && compareVersions(t.version, inst.version) > 0;
                const safePrev = sanitizeUrl(t.files?.previewDesktop || '', { allowLocalHttp: true });
                const isSlopi = t.author?.id === 'slopi';

                return `
                <div class="sttg-installed-row${isActive ? ' is-active-row' : ''}">
                    <div class="sttg-installed-thumb" data-sttg-act="open-detail" data-theme-id="${escapeHtml(t.id)}">
                        ${safePrev ? `<img src="${escapeHtml(safePrev)}" alt="${escapeHtml(t.title)}" loading="lazy" />` : ''}
                    </div>
                    <div class="sttg-installed-info">
                        <div class="sttg-installed-title-line">
                            <h3>${escapeHtml(t.title)}</h3>
                            <span class="sttg-version-chip">v${escapeHtml(inst?.version || t.version)}</span>
                            ${isActive ? '<span class="sttg-badge sttg-badge-active">✓ Активна сейчас</span>' : ''}
                            ${hasUpdate ? `<span class="sttg-badge sttg-badge-update">Доступно v${escapeHtml(t.version)}</span>` : ''}
                        </div>
                        <div class="sttg-installed-sub">
                            Автор: <strong>${escapeHtml(t.author?.handle || '')}</strong> · Размер: ${escapeHtml(formatByteSize(t.files?.sizeBytes || 0))}
                            ${isSlopi && t.features?.hasSplash ? ' · <span class="sttg-slopi-auto-note">✦ Фирменная заставка и панель Слоппи активны автоматически</span>' : ''}
                        </div>
                    </div>
                    <div class="sttg-installed-actions">
                        ${
                            hasUpdate
                                ? `<button type="button" class="sttg-btn sttg-btn-update" data-sttg-act="install-theme" data-theme-id="${escapeHtml(t.id)}" data-force="1">Обновить до v${escapeHtml(t.version)}</button>`
                                : ''
                        }
                        <button type="button" class="sttg-btn ${isActive ? 'sttg-btn-active' : 'sttg-btn-primary'}" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(t.id)}">
                            ${isActive ? '✓ Активна' : 'Применить'}
                        </button>
                        <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="open-detail" data-theme-id="${escapeHtml(t.id)}">Детали</button>
                    </div>
                </div>`;
            })
            .join('')}
    </div>`;
}

export const SLOPPY_HELPER_BOT_URL = 'https://t.me/SloppyHelper_bot';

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
                            ? `<button type="button" class="sttg-btn sttg-btn-secondary-strong" data-sttg-act="grab-current-st-theme">✨ Взять мою активную тему из Таверны</button>`
                            : ''
                    }
                    <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                        📂 Загрузить .json файл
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
                    ${categories
                        .map(s => {
                            const on = Array.isArray(draft.styles) && draft.styles.includes(s.id);
                            return `<button type="button" class="sttg-filter-chip${on ? ' is-on' : ''}" data-sttg-act="toggle-draft-style" data-style="${escapeHtml(s.id)}">${escapeHtml(s.label)}</button>`;
                        })
                        .join('')}
                </div>
                <div class="sttg-form-group sttg-mt-8">
                    <label class="sttg-label" for="sttgSubSuggestedCat">Предложить свою категорию (если нет в списке)</label>
                    <input id="sttgSubSuggestedCat" class="sttg-input" type="text" maxlength="40" placeholder="Например: Нуар / Детектив" data-sttg-draft="suggestedCategory" value="${escapeHtml(draft.suggestedCategory || '')}" />
                </div>
                <div class="sttg-chip-picker sttg-mt-8">
                    <button type="button" class="sttg-filter-chip${draft.animated ? ' is-on' : ''}" data-sttg-act="toggle-draft-bool" data-field="animated">⚡ Есть CSS-анимации</button>
                    <button type="button" class="sttg-filter-chip${!draft.animated ? ' is-on' : ''}" data-sttg-act="set-draft-static">🧘 Без анимаций (Static)</button>
                    <button type="button" class="sttg-filter-chip${draft.minimalism ? ' is-on' : ''}" data-sttg-act="toggle-draft-bool" data-field="minimalism">✨ Минимализм</button>
                </div>
            </div>

            <div class="sttg-form-grid-2">
                <div class="sttg-form-group">
                    <span class="sttg-label">3. Скриншоты-превью</span>
                    <div class="sttg-upload-pair">
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            🖥 Превью ПК ${draft.previewDesktopDataUrl ? '✓' : ''}
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="preview-desktop" hidden />
                        </label>
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            📱 Превью Моб ${draft.previewMobileDataUrl ? '✓' : ''}
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="preview-mobile" hidden />
                        </label>
                    </div>
                </div>
                <div class="sttg-form-group">
                    <span class="sttg-label">4. Обои темы (необязательно)</span>
                    <div class="sttg-upload-pair">
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            🖼 Обои ПК ${draft.wallpaperDesktop ? '✓' : ''}
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="wallpaper-desktop" hidden />
                        </label>
                        <label class="sttg-btn sttg-btn-ghost sttg-upload-label">
                            📱 Обои Моб ${draft.wallpaperMobile ? '✓' : ''}
                            <input type="file" accept="image/png,image/jpeg,image/webp" data-sttg-file="wallpaper-mobile" hidden />
                        </label>
                    </div>
                </div>
            </div>

            <div class="sttg-submit-cta-bar">
                <button type="button" class="sttg-btn sttg-btn-primary sttg-btn-lg" data-sttg-act="export-theme-pack">⬇ Скачать готовый theme-pack.json</button>
                <a class="sttg-btn sttg-btn-secondary-strong sttg-btn-lg" href="${escapeHtml(botUrl)}" target="_blank" rel="noopener noreferrer">✈ Отправить в @SloppyHelper_bot ↗</a>
                <a class="sttg-btn sttg-btn-ghost sttg-btn-lg" href="${escapeHtml(botUrl)}" target="_blank" rel="noopener noreferrer">🐞 Баг-репорт (@SloppyHelper_bot)</a>
            </div>
        </form>

        <aside class="sttg-submit-preview-col">
            <span class="sttg-eyebrow">ЖИВОЕ ПРЕВЬЮ КАРТОЧКИ</span>
            <article class="sttg-card" style="--sttg-card-accent: ${accent};">
                <div class="sttg-card-folder-ear">
                    <span class="sttg-ear-code">${escapeHtml((styleLabels[draft.styles?.[0]] || STYLE_LABELS[draft.styles?.[0]] || 'НОВАЯ ТЕМА').toUpperCase())}</span>
                </div>
                <div class="sttg-card-sheet">
                    <div class="sttg-card-media is-desktop-frame">
                        ${
                            previewImg
                                ? `<img class="sttg-card-img" src="${escapeHtml(previewImg)}" alt="Превью" />`
                                : `<div class="sttg-card-img-placeholder"><span>Загрузи скриншот ПК для превью</span></div>`
                        }
                        <div class="sttg-card-badges-top">
                            <span class="sttg-badge sttg-badge-new">● NEW</span>
                            <span class="sttg-badge ${draft.animated ? 'sttg-badge-anim' : 'sttg-badge-static'}">${draft.animated ? '⚡ Анимации' : '🧘 Без анимаций'}</span>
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
    const frame = state.detailFrame === 'mobile' && theme.files?.previewMobile ? 'mobile' : 'desktop';
    const imgUrl = sanitizeUrl(
        frame === 'mobile' && theme.files?.previewMobile ? theme.files.previewMobile : theme.files?.previewDesktop,
        { allowLocalHttp: true }
    );
    const accent = sanitizeHexColor(theme.series?.variantColor || theme.palette?.[2], '#eb5e91');
    const isActive = state.mode === 'st' && state.activeStThemeName === theme.stThemeName;
    const inst = state.installedMap[theme.id];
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

    return `
    <div class="sttg-detail-overlay" data-sttg-act="close-detail-backdrop">
        <div class="sttg-detail-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(theme.title)}" style="--sttg-card-accent: ${accent};">
            <div class="sttg-detail-topbar">
                <div class="sttg-detail-breadcrumbs">
                    <span class="sttg-eyebrow">${escapeHtml(theme.series ? theme.series.title : 'КАРТОЧКА ТЕМЫ')}</span>
                    <span class="sttg-version-chip">v${escapeHtml(theme.version)}</span>
                    ${theme.isDemoCreator ? '<span class="sttg-badge sttg-badge-demo">Демо другого креатора</span>' : ''}
                </div>
                <button type="button" class="sttg-icon-close" data-sttg-act="close-detail" aria-label="Закрыть предпросмотр">✕</button>
            </div>

            <div class="sttg-detail-grid">
                <div class="sttg-detail-stage ${frame === 'mobile' ? 'is-mobile-stage' : 'is-desktop-stage'}">
                    ${imgUrl ? `<img class="sttg-detail-img" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(theme.title)}" />` : ''}
                    ${
                        theme.files?.previewMobile
                            ? `<div class="sttg-frame-toggle sttg-detail-frame-toggle">
                                <button type="button" class="sttg-frame-btn${frame === 'desktop' ? ' is-on' : ''}" data-sttg-act="set-detail-frame" data-frame="desktop">🖥 Вид на ПК (16:10)</button>
                                <button type="button" class="sttg-frame-btn${frame === 'mobile' ? ' is-on' : ''}" data-sttg-act="set-detail-frame" data-frame="mobile">📱 Вид на телефоне (9:16)</button>
                            </div>`
                            : ''
                    }
                </div>

                <div class="sttg-detail-meta">
                    <h2 class="sttg-detail-title">${escapeHtml(theme.title)}</h2>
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
                                <span class="sttg-meta-caption">РАСЦВЕТКИ СЕРИИ (${seriesVariants.length}):</span>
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
                            <span class="sttg-meta-caption">ПАЛИТРА</span>
                            <div class="sttg-palette-hex-list">
                                ${(theme.palette || [])
                                    .map(hex => {
                                        const c = sanitizeHexColor(hex, '#333333');
                                        return `<span class="sttg-hex-chip"><i style="background:${c};"></i>${escapeHtml(c)}</span>`;
                                    })
                                    .join('')}
                            </div>
                        </div>
                        <div class="sttg-spec-line">
                            <span class="sttg-meta-caption">ОСОБЕННОСТИ</span>
                            <div class="sttg-card-tags-row">
                                <span class="sttg-pill-tag">${theme.features?.animated ? '⚡ С анимациями' : '🧘 Без анимаций (Static)'}</span>
                                ${theme.features?.hasSplash ? '<span class="sttg-pill-tag">🎬 Фирменная заставка</span>' : ''}
                                ${theme.features?.hasMobile ? '<span class="sttg-pill-tag">📱 Обои ПК + Телефон</span>' : ''}
                                ${(theme.styles || []).map(s => `<span class="sttg-pill-tag">${escapeHtml(styleLabels[s] || STYLE_LABELS[s] || s)}</span>`).join('')}
                                ${(theme.tags || []).map(tag => `<span class="sttg-pill-tag">#${escapeHtml(tag)}</span>`).join('')}
                            </div>
                        </div>
                    </div>

                    ${
                        state.mode === 'st'
                            ? `<div class="sttg-detail-install-box">
                                ${
                                    safeBgPc
                                        ? `<label class="sttg-check-row">
                                            <input type="checkbox" data-sttg-opt="install-wallpapers" ${state.installWallpapers !== false ? 'checked' : ''} />
                                            <span>Установить и применить парные обои темы (ПК / Телефон)</span>
                                        </label>`
                                        : ''
                                }
                                ${
                                    theme.author?.id === 'slopi' && theme.features?.hasSplash
                                        ? `<div class="sttg-slopi-auto-banner">✦ Фирменная заставка с окнами и компактная кнопка верхней панели <code>[· v ·]</code> включаются для этой темы автоматически.</div>`
                                        : ''
                                }
                                <div class="sttg-detail-cta-row">
                                    ${
                                        hasUpdate
                                            ? `<button type="button" class="sttg-btn sttg-btn-update sttg-btn-lg" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}" data-force="1">Обновить и применить (v${escapeHtml(theme.version)})</button>`
                                            : isInstalled
                                              ? `<button type="button" class="sttg-btn ${isActive ? 'sttg-btn-active' : 'sttg-btn-primary'} sttg-btn-lg" data-sttg-act="apply-theme" data-theme-id="${escapeHtml(theme.id)}">${isActive ? '✓ Тема уже активна (применить фон)' : 'Применить тему'}</button>
                                                 <button type="button" class="sttg-btn sttg-btn-ghost" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}" data-force="1">Переустановить из витрины</button>`
                                              : `<button type="button" class="sttg-btn sttg-btn-primary sttg-btn-lg" data-sttg-act="install-theme" data-theme-id="${escapeHtml(theme.id)}">⬇ Установить и применить</button>`
                                    }
                                </div>
                            </div>`
                            : `<div class="sttg-detail-install-box">
                                <div class="sttg-detail-cta-row">
                                    ${safeThemeJson ? `<a class="sttg-btn sttg-btn-primary sttg-btn-lg" href="${escapeHtml(safeThemeJson)}" download="${escapeHtml(theme.stThemeName || theme.slug)}.json">⬇ Скачать тему (.json)</a>` : ''}
                                    ${safeBgPc ? `<a class="sttg-btn sttg-btn-ghost" href="${escapeHtml(safeBgPc)}" download="${escapeHtml(theme.slug)}-desktop.jpg">Обои ПК</a>` : ''}
                                    ${safeBgMob ? `<a class="sttg-btn sttg-btn-ghost" href="${escapeHtml(safeBgMob)}" download="${escapeHtml(theme.slug)}-mobile.jpg">Обои Телефон</a>` : ''}
                                </div>
                                <p class="sttg-web-hint">Или установи расширение <strong>SillyTavern-Themateka</strong> в свою Таверну, чтобы применять темы и парные обои в 1 клик!</p>
                            </div>`
                    }
                </div>
            </div>
        </div>
    </div>`;
}

/**
 * Рендерит панель фильтров и сетку карточек для вкладок «Витрина» и «Новинки».
 */
export function renderBrowseTabHtml(catalog, state, isWhatsNewTab = false) {
    const allThemes = Array.isArray(catalog?.themes) ? catalog.themes : [];
    const filters = state.filters;
    const { styleFilters, styleLabels } = resolveCatalogCategories(catalog);
    const filtered = filterAndSortThemes(allThemes, filters, { onlyNew: isWhatsNewTab, styleLabels });
    const cards = groupThemesIntoCards(filtered, {
        allCatalogThemes: allThemes,
        expandSeries: filters.expandSeries,
        activeColor: filters.color,
        selectedVariantBySeries: state.selectedVariantBySeries,
    });

    const unreadCount = allThemes.filter(t => t.isNew && !state.seenIds.has(t.id)).length;
    const activeAuthor = filters.authorId !== 'all' ? (catalog?.authors || []).find(a => a.id === filters.authorId) : null;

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

    <section class="sttg-filters-panel" aria-label="Поиск и фильтры тем">
        <div class="sttg-search-row">
            <div class="sttg-search-box">
                <span class="sttg-search-icon" aria-hidden="true">⌕</span>
                <input type="search"
                       class="sttg-search-input"
                       id="sttgSearchInput"
                       placeholder="Поиск по названию, серии («Потоскуем»), автору (@Sloppy) или тегам..."
                       value="${escapeHtml(filters.query)}"
                       aria-label="Поиск тем" />
                ${
                    filters.query
                        ? `<button type="button" class="sttg-search-clear" data-sttg-act="clear-search" aria-label="Очистить поиск">✕</button>`
                        : ''
                }
            </div>

            <div class="sttg-sort-group">
                <select class="sttg-select" data-sttg-act="change-sort" aria-label="Сортировка">
                    ${SORT_OPTIONS.filter(o => catalog?.statsApiUrl || (o.id !== 'popular' && o.id !== 'loved')).map(o => `<option value="${escapeHtml(o.id)}" ${filters.sortBy === o.id ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                </select>
                <button type="button"
                        class="sttg-btn sttg-btn-ghost sttg-expand-toggle${filters.expandSeries ? ' is-on' : ''}"
                        data-sttg-act="toggle-expand-series"
                        title="Показать все перекрасы серии отдельными карточками">
                    ${filters.expandSeries ? '⊞ Сгруппировать серии' : '⊟ Развернуть перекрасы'}
                </button>
            </div>
        </div>

        <div class="sttg-swatches-row" role="group" aria-label="Фильтр по цвету">
            ${COLOR_FILTERS.map(c => {
                const on = filters.color === c.id;
                return `<button type="button"
                                class="sttg-color-btn${on ? ' is-on' : ''}"
                                data-sttg-act="set-color"
                                data-color="${escapeHtml(c.id)}"
                                aria-pressed="${on ? 'true' : 'false'}">
                    <span class="sttg-swatch-circle" style="background:${c.swatch};"></span>
                    <span class="sttg-color-name">${escapeHtml(c.label)}</span>
                </button>`;
            }).join('')}
        </div>

        <div class="sttg-chips-bar">
            <div class="sttg-style-chips" role="group" aria-label="Категории стиля">
                ${styleFilters.map(s => {
                    const on = filters.style === s.id;
                    return `<button type="button" class="sttg-filter-chip${on ? ' is-on' : ''}" data-sttg-act="set-style" data-style="${escapeHtml(s.id)}">${escapeHtml(s.label)}</button>`;
                }).join('')}
            </div>

            <div class="sttg-feature-chips" role="group" aria-label="Фильтр по фичам">
                <button type="button" class="sttg-filter-chip${filters.animMode === 'animated' ? ' is-on' : ''}" data-sttg-act="set-anim" data-anim="animated">⚡ С анимациями</button>
                <button type="button" class="sttg-filter-chip${filters.animMode === 'static' ? ' is-on' : ''}" data-sttg-act="set-anim" data-anim="static">🧘 Без анимаций</button>
                <button type="button" class="sttg-filter-chip${filters.onlySplash ? ' is-on' : ''}" data-sttg-act="toggle-splash">🎬 С заставкой</button>
                <button type="button" class="sttg-filter-chip${filters.onlyMobile ? ' is-on' : ''}" data-sttg-act="toggle-mobile">📱 ПК + Телефон</button>
            </div>
        </div>

        ${
            activeAuthor || filters.color !== 'all' || filters.style !== 'all' || filters.animMode !== 'all' || filters.onlySplash || filters.onlyMobile || filters.query
                ? `<div class="sttg-active-filters-strip">
                    <span class="sttg-results-count">Найдено: <strong>${cards.length}</strong> ${cards.length === 1 ? 'карточка' : 'карточек'} (тем: ${filtered.length})</span>
                    ${activeAuthor ? `<span class="sttg-active-author-pill">Автор: ${escapeHtml(activeAuthor.handle)} <button type="button" data-sttg-act="clear-author" aria-label="Сбросить автора">✕</button></span>` : ''}
                    <button type="button" class="sttg-reset-link" data-sttg-act="reset-filters">Сбросить все фильтры</button>
                </div>`
                : ''
        }
    </section>

    ${
        cards.length > 0
            ? `<div class="sttg-cards-grid">
                ${cards.map(card => renderThemeCardHtml(card, state, styleLabels)).join('')}
            </div>`
            : `<div class="sttg-empty-box">
                <div class="sttg-empty-icon">🔍</div>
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
 * Рендерит всплывающую панель настроек источника каталога и уведомлений внутри самой витрины.
 */
export function renderSourcePopoverHtml(settings) {
    const activePreset = detectCatalogUrlPreset(settings?.primaryCatalogUrl);
    return `
    <div class="sttg-source-panel">
        <div class="sttg-source-head">
            <strong>⚙ Источник каталога и уведомления</strong>
            <button type="button" class="sttg-icon-close" data-sttg-act="toggle-source-panel" aria-label="Закрыть настройки">✕</button>
        </div>
        <div class="sttg-preset-row" role="group" aria-label="Пресеты источника каталога">
            <span class="sttg-preset-caption">Быстрый пресет:</span>
            <button type="button" class="sttg-chip${activePreset === 'github_raw' ? ' is-active' : ''}" data-sttg-act="apply-url-preset" data-preset="github_raw">Авто: GitHub Raw → Pages → локальный</button>
            <button type="button" class="sttg-chip${activePreset === 'github_pages' ? ' is-active' : ''}" data-sttg-act="apply-url-preset" data-preset="github_pages">GitHub Pages → Raw → локальный</button>
            <button type="button" class="sttg-chip${activePreset === 'local' ? ' is-active' : ''}" data-sttg-act="apply-url-preset" data-preset="local">Только локальный site/catalog.json</button>
        </div>
        <div class="sttg-form-grid-2">
            <div class="sttg-form-group">
                <label class="sttg-label" for="sttgPrimaryUrl">1. Основной URL <code>catalog.json</code> (GitHub Raw / VPS)</label>
                <input id="sttgPrimaryUrl" class="sttg-input" type="url" placeholder="${escapeHtml(CATALOG_PRESET_URLS.githubRaw)}" data-sttg-setting="primaryCatalogUrl" value="${escapeHtml(settings.primaryCatalogUrl || '')}" />
            </div>
            <div class="sttg-form-group">
                <label class="sttg-label" for="sttgFallbackUrl">2. Резервный URL <code>catalog.json</code> (+ 3. авто-фолбэк <code>site/catalog.json</code>)</label>
                <input id="sttgFallbackUrl" class="sttg-input" type="url" placeholder="${escapeHtml(CATALOG_PRESET_URLS.githubPages)}" data-sttg-setting="fallbackCatalogUrl" value="${escapeHtml(settings.fallbackCatalogUrl || '')}" />
            </div>
        </div>
        <div class="sttg-source-bottom-row">
            <div class="sttg-form-group">
                <label class="sttg-label" for="sttgNotifyMode">Уведомления о новых темах при входе в Таверну</label>
                <select id="sttgNotifyMode" class="sttg-select" data-sttg-setting="notifyMode">
                    <option value="all" ${settings.notifyMode === 'all' ? 'selected' : ''}>Все новые темы</option>
                    <option value="subscribed" ${settings.notifyMode === 'subscribed' ? 'selected' : ''}>Только избранные авторы</option>
                    <option value="off" ${settings.notifyMode === 'off' ? 'selected' : ''}>Выключены</option>
                </select>
            </div>
            <div class="sttg-source-actions">
                <a class="sttg-btn sttg-btn-ghost" href="${escapeHtml(SLOPPY_HELPER_BOT_URL)}" target="_blank" rel="noopener noreferrer">🐞 Баг-репорт (@SloppyHelper_bot)</a>
                <button type="button" class="sttg-btn sttg-btn-secondary-strong" data-sttg-act="reload-catalog">↻ Обновить каталог</button>
            </div>
        </div>
    </div>`;
}

/**
 * Рендерит всю оболочку Витрины (Шапка + Переключатель скинов Скетчбук / Bloom + Вкладки-папки + Контент + Детальная модалка).
 */
export function renderFullShowcaseHtml(catalog, state) {
    const skin = state.skin === 'bloom' ? 'bloom' : 'sketch';
    const tab = state.activeTab || 'showcase';
    const allThemes = Array.isArray(catalog?.themes) ? catalog.themes : [];
    const unreadCount = allThemes.filter(t => t.isNew && !state.seenIds.has(t.id)).length;
    const installedCount = allThemes.filter(t => Boolean(state.installedMap[t.id])).length;
    const authorsCount = Array.isArray(catalog?.authors) ? catalog.authors.length : 0;

    let tabBodyHtml = '';
    if (tab === 'whatsnew') {
        tabBodyHtml = renderBrowseTabHtml(catalog, state, true);
    } else if (tab === 'authors') {
        tabBodyHtml = renderAuthorsTabHtml(catalog, state.subscribedAuthors);
    } else if (tab === 'installed') {
        tabBodyHtml = renderInstalledTabHtml(catalog, state);
    } else if (tab === 'submit') {
        tabBodyHtml = renderSubmitTabHtml(state.submitDraft, catalog, state.mode);
    } else {
        tabBodyHtml = renderBrowseTabHtml(catalog, state, false);
    }

    const detailTheme = state.detailThemeId ? allThemes.find(t => t.id === state.detailThemeId) : null;
    const { styleLabels } = resolveCatalogCategories(catalog);

    return `
    <div class="sttg-shell" data-sttg-skin="${skin}" data-sttg-mode="${escapeHtml(state.mode)}">
        <header class="sttg-header">
            ${skin === 'bloom' ? renderBloomDecorHtml() : '<div class="sttg-sketch-decor" aria-hidden="true"></div>'}

            <div class="sttg-header-top">
                <div class="sttg-brand">
                    <div class="sttg-brand-title-row">
                        <span class="sttg-logo-word">${skin === 'bloom' ? 'Themateka' : 'Тематека'}</span>
                        <span class="sttg-brand-pill">${skin === 'bloom' ? 'ТЕМАТЕКА · ST' : 'themateka'}</span>
                    </div>
                    <div class="sttg-brand-sub">
                        <span class="sttg-brand-journal">ВИТРИНА И КАРТОТЕКА АВТОРСКИХ ТЕМ</span>
                        <span class="sttg-hand-note">темы · обои · уютные чаты</span>
                    </div>
                </div>

                <div class="sttg-header-controls">
                    <div class="sttg-skin-switcher" role="group" aria-label="Переключатель дизайна витрины">
                        <button type="button"
                                class="sttg-skin-btn${skin === 'sketch' ? ' is-active' : ''}"
                                data-sttg-act="set-skin"
                                data-skin="sketch"
                                aria-pressed="${skin === 'sketch' ? 'true' : 'false'}">
                            ✎ Скетчбук
                        </button>
                        <button type="button"
                                class="sttg-skin-btn${skin === 'bloom' ? ' is-active' : ''}"
                                data-sttg-act="set-skin"
                                data-skin="bloom"
                                aria-pressed="${skin === 'bloom' ? 'true' : 'false'}">
                            📓 Картотека · Bloom
                        </button>
                    </div>

                    ${
                        state.mode === 'st'
                            ? `<button type="button" class="sttg-icon-btn${state.sourcePanelOpen ? ' is-on' : ''}" data-sttg-act="toggle-source-panel" title="Настройки источника каталога и уведомлений" aria-label="Настройки витрины">⚙</button>
                               <button type="button" class="sttg-icon-btn sttg-close-modal-btn" data-sttg-act="close-showcase" title="Закрыть витрину (Esc)" aria-label="Закрыть витрину">✕</button>`
                            : `<a class="sttg-btn sttg-btn-ghost" href="${escapeHtml(sanitizeUrl(catalog?.repoUrl || '', { allowLocalHttp: false }) || '#')}" target="_blank" rel="noopener noreferrer">GitHub расширения ↗</a>`
                    }
                </div>
            </div>

            ${state.mode === 'st' && state.sourcePanelOpen ? renderSourcePopoverHtml(state.settings) : ''}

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
                            <span class="sttg-tab-label">Установленные</span>
                            <span class="sttg-tab-count">${installedCount}</span>
                        </button>`
                        : ''
                }
                <button type="button" role="tab" aria-selected="${tab === 'submit'}" class="sttg-tab sttg-tab-5${tab === 'submit' ? ' is-active' : ''}" data-sttg-act="switch-tab" data-tab="submit">
                    <span class="sttg-tab-label">+ Предложить тему</span>
                </button>
            </nav>
        </header>

        <main class="sttg-main-sheet">
            ${state.statusBanner ? `<div class="sttg-status-toast sttg-status-${['info', 'success', 'error'].includes(state.statusBanner.kind) ? state.statusBanner.kind : 'info'}">${escapeHtml(state.statusBanner.text)}</div>` : ''}
            ${tabBodyHtml}
            <footer class="sttg-footer-bar">
                <span class="sttg-footer-brand">Тематека · Themateka</span>
                <div class="sttg-footer-links">
                    <a class="sttg-footer-link" href="${escapeHtml(sanitizeUrl(catalog?.botUrl || SLOPPY_HELPER_BOT_URL, { allowLocalHttp: false }) || SLOPPY_HELPER_BOT_URL)}" target="_blank" rel="noopener noreferrer">✈ Предложить тему (@SloppyHelper_bot)</a>
                    <a class="sttg-footer-link" href="${escapeHtml(sanitizeUrl(catalog?.botUrl || SLOPPY_HELPER_BOT_URL, { allowLocalHttp: false }) || SLOPPY_HELPER_BOT_URL)}" target="_blank" rel="noopener noreferrer">🐞 Баг-репорт (@SloppyHelper_bot)</a>
                    <a class="sttg-footer-link" href="${escapeHtml(sanitizeUrl(catalog?.repoUrl || 'https://github.com/sloppyvrush/SillyTavern-Themateka', { allowLocalHttp: false }) || 'https://github.com/sloppyvrush/SillyTavern-Themateka')}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
                </div>
            </footer>
        </main>

        ${detailTheme ? renderDetailDrawerHtml(detailTheme, allThemes, state, styleLabels) : ''}
    </div>`;
}
