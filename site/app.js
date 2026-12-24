// Тематека · веб-витрина «Ночная мастерская».
// Свой дизайн сайта, отдельный от витрины внутри таверны. Данные и безопасность — общие:
// ./lib/security.js (санитизация каталога) и ./lib/catalog-core.js (фильтры, серии, theme-pack).

import { normalizeCatalog, sanitizeStThemeObject, escapeHtml, sanitizeHexColor, sanitizeUrl } from './lib/security.js';
import {
    COLOR_FILTERS,
    SORT_OPTIONS,
    resolveCatalogCategories,
    resolveCatalogColors,
    createDefaultFilters,
    filterAndSortThemes,
    groupThemesIntoCards,
    buildCreatorThemePack,
    formatByteSize,
    applyThemeStats,
    formatCount,
    buildSafeStatsEndpoint,
    getThemeMedia,
    pickThemeFramePreview,
    getThemePaletteEntries,
} from './lib/catalog-core.js';
import { initSketches } from './js/sketch.js';
import { mountDoodles, doodle } from './js/doodles.js';
import { loadArt, applyArt, artUrl } from './js/art.js';
import { initLightbox, openLightbox, setLightboxLabels, setLightboxCatalogThemes } from './js/lightbox.js';
import { initFx, toast, say, revealIn, registerSecret } from './js/fx.js';
import { icoDownloadSvg, icoArrowRightSvg, icoHeartSvg, renderSiteChannelLinkHtml } from './js/ui-icons.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = escapeHtml;

/* ---------- Хранилище браузера (без него сайт тоже работает) ---------- */
const store = {
    get(key, fallback) {
        try {
            const v = localStorage.getItem(key);
            return v == null ? fallback : JSON.parse(v);
        } catch {
            return fallback;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
        } catch {
            /* приватный режим — живём без памяти */
        }
    },
};

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,95}$/i;

const state = {
    catalog: { authors: [], themes: [] },
    filters: createDefaultFilters(),
    pick: { colors: new Set(), styles: new Set() },
    view: 'all', // 'all' | 'following'
    panelOpen: false,
    following: new Set((store.get('themateka.following', []) || []).filter(id => typeof id === 'string' && ID_RE.test(id))),
    statsOn: false,
    selected: {},
};

export function plural(n, forms) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
}

function themeTitle(t) {
    if (t.series?.title && t.series?.variantLabel) return t.series.title;
    return t.title || t.stThemeName || 'Тема';
}

function shortTitle(t) {
    if (t.series?.variantLabel) {
        const base = String(t.series.title || t.title || '').split('·').pop().trim();
        return `${base} · ${t.series.variantLabel}`;
    }
    return t.title || t.stThemeName || 'Тема';
}

/** Категории витрины: 12 базовых + catalog.categories[] + всё, что встретилось в темах. */
function cats() {
    return resolveCatalogCategories(state.catalog);
}

function refreshDecor(root) {
    mountDoodles(root);
    initSketches(root);
    applyArt(root);
    revealIn(root);
}

/* ---------- Hero ---------- */

function renderStats() {
    const themes = state.catalog.themes;
    const authors = state.catalog.authors.length;
    const ul = $('[data-stats]');
    if (!ul) return;
    ul.innerHTML = `
        <li><b data-sketch="circle" data-seed="st-a">${themes.length}</b> ${plural(themes.length, ['тема', 'темы', 'тем'])}</li>
        <li><b data-sketch="circle" data-seed="st-b">${authors}</b> ${plural(authors, ['автор', 'автора', 'авторов'])}</li>`;
    refreshDecor(ul);
}

/* ---------- Лента «новые темы» ---------- */

function ribbonCards() {
    const list = filterAndSortThemes(state.catalog.themes, createDefaultFilters());
    return groupThemesIntoCards(list, { allCatalogThemes: state.catalog.themes, expandSeries: false, activeColor: 'all', selectedVariantBySeries: {} }).slice(0, 12);
}

function renderRibbon() {
    const track = $('[data-ribbon]');
    if (!track) return;
    const cards = ribbonCards();
    if (!cards.length) {
        track.innerHTML = '';
        return;
    }
    const items = cards
        .map((c, i) => {
            const t = c.activeTheme;
            const media = getThemeMedia(t);
            const src = pickThemeFramePreview(t, 'desktop', media) || pickThemeFramePreview(t, 'mobile', media);
            const rot = (((i * 37) % 9) - 4) * 0.55;
            const n = c.kind === 'series' ? c.variants.length : 1;
            const drops =
                c.kind === 'series'
                    ? `<span class="mini-drops">${c.variants
                          .slice(0, 6)
                          .map(v => `<i style="--c:${sanitizeHexColor(v.series?.variantColor || v.palette?.[2] || '#f2a7bd')}"></i>`)
                          .join('')}</span>`
                    : '';
            return `<button type="button" class="mini" style="--rot:${rot.toFixed(2)}deg" data-act="ribbon-open" data-card="${esc(c.cardKey)}" data-theme-id="${esc(t.id)}" aria-label="Открыть «${esc(themeTitle(t))}» на весь экран">
                <span class="mini-in" data-sketch="box-light" data-seed="rb-${esc(c.cardKey)}">
                    <span class="tape" style="--tr:${(rot * -4).toFixed(0)}deg"></span>
                    <span class="mini-shot">${src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" />` : ''}${t.isNew ? '<span class="stamp stamp-new">новинка!</span>' : ''}</span>
                    <span class="mini-body">
                        <span class="mini-title">${esc(themeTitle(t))}</span>
                        <span class="mini-meta"><span class="hand mini-author">${esc(t.author?.handle || t.author?.name || '')}</span><span class="mini-count hand">${n > 1 ? `${drops}${n} ${plural(n, ['перекрас', 'перекраса', 'перекрасов'])}` : `<span class="mini-drops">${(t.palette || []).slice(0, 4).map(c => `<i style="--c:${sanitizeHexColor(c)}"></i>`).join('')}</span>`}</span></span>
                    </span>
                </span>
            </button>`;
        })
        .join('');
    track.innerHTML = `<div class="ribbon-row">${items}</div><div class="ribbon-row" aria-hidden="true">${items}</div>`;
    track.querySelectorAll('.ribbon-row[aria-hidden] button').forEach(b => b.setAttribute('tabindex', '-1'));
    refreshDecor(track);
}

/* ---------- Фильтры ---------- */

const SORT_CHIPS = [
    { id: 'newest', label: 'новые' },
    { id: 'popular', label: 'популярные', needsStats: true },
    { id: 'loved', label: 'любимые', needsStats: true },
    { id: 'title', label: 'от А до Я' },
];

function activeFilterCount() {
    const f = state.filters;
    return state.pick.colors.size + (f.animMode !== 'all' ? 1 : 0) + (f.designMode && f.designMode !== 'all' ? 1 : 0) + (f.platformMode && f.platformMode !== 'all' ? 1 : 0) + (f.onlySplash ? 1 : 0);
}

/** Квадратик-галочка в стиле «без анимаций / с анимациями». */
function box(act, on, label, attrs = '', extra = '') {
    return `<button type="button" class="tog ${on ? 'is-on' : ''}" data-act="${act}" ${attrs} aria-pressed="${on}"><span class="tog-box" data-sketch="box-light" data-seed="${esc(act)}-${esc(label)}">${on ? '<span class="tog-check">✓</span>' : ''}</span>${extra}${esc(label)}</button>`;
}

function renderFilters() {
    const bar = $('[data-filters]');
    if (!bar) return;
    const f = state.filters;
    const count = activeFilterCount();
    const sorts = SORT_CHIPS.filter(o => !o.needsStats || state.statsOn)
        .map(
            o => `<button type="button" class="sort-chip hand ${f.sortBy === o.id ? 'is-on' : ''}" data-act="sort" data-sort-id="${esc(o.id)}" aria-pressed="${f.sortBy === o.id}">${esc(o.label)}${f.sortBy === o.id ? `<span class="sort-ring" data-sketch="circle" data-seed="so-${esc(o.id)}"></span>` : ''}</button>`
        )
        .join('');
    const follows = state.following.size;
    const colorsHtml = resolveCatalogColors(state.catalog)
        .colorFilters.filter(c => c.id !== 'all')
        .map(c => {
            const sw = c.isCustom ? sanitizeHexColor(c.hex, '#888888') : c.swatch;
            return box('pick-color', state.pick.colors.has(c.id), c.label, `data-color="${esc(c.id)}"`, `<span class="mini-blob" style="--sw:${esc(sw)}"></span>`);
        })
        .join('');
    bar.innerHTML = `
        <div class="view-tabs" role="tablist" aria-label="Какие темы показать">
            <button type="button" role="tab" class="view-tab ${state.view === 'all' ? 'is-on' : ''}" data-act="view" data-view="all" aria-selected="${state.view === 'all'}">все темы${state.view === 'all' ? '<span class="view-line" data-sketch="underline" data-seed="vt-all"></span>' : ''}</button>
            <button type="button" role="tab" class="view-tab ${state.view === 'following' ? 'is-on' : ''}" data-act="view" data-view="following" aria-selected="${state.view === 'following'}">мои авторы <span class="view-count">${follows}</span>${state.view === 'following' ? '<span class="view-line" data-sketch="underline" data-seed="vt-fol"></span>' : ''}</button>
        </div>
        <div class="filter-bar">
            <label class="search">
                <span class="search-ico" aria-hidden="true">${doodle('spiral', 'search')}</span>
                <input type="search" data-search placeholder="поиск: «потоскуем», @Sloppy, зима, готика…" value="${esc(f.query)}" autocomplete="off" />
                <span class="search-line" data-sketch="line" data-seed="search"></span>
            </label>
            <button type="button" class="filters-btn ${state.panelOpen ? 'is-open' : ''}" data-act="toggle-panel" aria-expanded="${state.panelOpen}" aria-controls="filtersPanel" data-sketch="box-light" data-seed="fbtn">
                <span class="filters-ico" aria-hidden="true">${doodle('swatch', 'fbtn')}</span>
                фильтры${count ? `<span class="filters-badge">${count}</span>` : ''}
                <span class="filters-caret" aria-hidden="true">▾</span>
            </button>
        </div>
        <div class="filter-row sorts">
            <span class="hand sort-label">сортировка:</span>${sorts}
            <span class="sorts-gap"></span>
            ${box('expand', f.expandSeries, 'развернуть перекрасы')}
        </div>
        <div class="filters-panel ${state.panelOpen ? 'is-open' : ''}" id="filtersPanel" ${state.panelOpen ? '' : 'inert'}>
            <div class="filters-panel-in" data-sketch="box-hatch" data-seed="fpanel">
                <fieldset class="fp-group">
                    <legend class="hand">цвет</legend>
                    <div class="fp-boxes">${colorsHtml}</div>
                </fieldset>
                <fieldset class="fp-group fp-row">
                    <legend class="hand">оформление и анимации</legend>
                    <div class="fp-boxes">
                        ${box('anim-static', f.animMode === 'static', 'без анимаций')}
                        ${box('anim-on', f.animMode === 'animated', 'с анимациями')}
                        ${box('design-minimal', f.designMode === 'minimal', 'минималистичная')}
                        ${box('design-detailed', f.designMode === 'detailed', 'детализированная')}
                        ${box('splash', f.onlySplash, 'с экраном загрузки')}
                    </div>
                </fieldset>
                <fieldset class="fp-group fp-row">
                    <legend class="hand">устройство</legend>
                    <div class="fp-boxes">
                        ${box('plat-desktop', f.platformMode === 'desktop', 'только ПК')}
                        ${box('plat-mobile', f.platformMode === 'mobile', 'только телефон')}
                        ${box('plat-both', f.platformMode === 'both', 'ПК + телефон')}
                    </div>
                </fieldset>
                <div class="fp-foot">
                    <span class="hand fp-hint">галочки внутри одной группы складываются: «красный» + «голубой» покажет и те, и те</span>
                    ${count ? '<button type="button" class="link-btn hand" data-act="reset">снять все галочки ✕</button>' : ''}
                </div>
            </div>
        </div>`;
    refreshDecor(bar);
}

/** Перерисовать фильтры, не теряя фокус поиска. */
function rerenderFilters() {
    const had = document.activeElement?.matches?.('[data-search]');
    renderFilters();
    if (had) {
        const inp = $('[data-search]');
        inp?.focus();
        inp?.setSelectionRange(inp.value.length, inp.value.length);
    }
}

/* ---------- Карточки ---------- */

function stamps(t, media) {
    const out = [];
    if (t.isNew) out.push('<span class="stamp stamp-new">новинка!</span>');
    if (media?.splash) {
        out.push(`<button type="button" class="stamp stamp-splash" data-act="open" data-theme-id="${esc(t.id)}" data-tab="splash" title="Открыть заставку${media.splash.type === 'video' ? ' (видео)' : ''}">Заставка ▶</button>`);
    } else if (t.features?.hasSplash) {
        out.push('<span class="stamp">заставка</span>');
    }
    if (media && media.previews.length > 2) {
        out.push(`<span class="stamp stamp-count">${media.previews.length} превью</span>`);
    }
    out.push(`<span class="stamp">${t.features?.animated ? 'анимации' : 'без анимаций'}</span>`);
    if (t.isDemoCreator) out.push('<span class="stamp stamp-demo">демо</span>');
    return out.join('');
}

function statsHtml(t) {
    if (!state.statsOn || !t.stats) return '';
    const liked = t.stats.liked;
    return `<div class="card-stats">
        <button type="button" class="like ${liked ? 'is-liked' : ''}" data-act="like" data-theme-id="${esc(t.id)}" aria-pressed="${liked}" title="${liked ? 'Убрать сердечко' : 'Нравится'}">
            <span class="like-heart" data-doodle="heart" data-seed="lk-${esc(t.id)}"></span><span class="like-n">${esc(formatCount(t.stats.likes))}</span>
        </button>
        <span class="dl-n hand" title="Скачиваний">${icoDownloadSvg()}<span>${esc(formatCount(t.stats.downloads))} ${plural(t.stats.downloads, ['скачивание', 'скачивания', 'скачиваний'])}</span></span>
    </div>`;
}

function cardHtml(card, idx, opts = {}) {
    const t = card.activeTheme;
    const key = card.cardKey;
    const series = card.kind === 'series';
    const media = getThemeMedia(t);
    const desktopSrc = pickThemeFramePreview(t, 'desktop', media);
    const mobileSrc = pickThemeFramePreview(t, 'mobile', media);
    const palEntries = getThemePaletteEntries(t);
    const pal = [...palEntries.filter(e => !e.isCustom).slice(0, 5), ...palEntries.filter(e => e.isCustom).slice(0, 3)]
        .map(e => `<span class="dab ${e.isCustom ? 'dab-custom' : ''}" style="--c:${sanitizeHexColor(e.hex)}" title="${esc(e.isCustom ? `${e.label} · ${e.hex}` : e.hex)}"></span>`)
        .join('');
    const dots = series
        ? `<div class="variants">
            <span class="hand variants-label">${card.variants.length} ${plural(card.variants.length, ['перекрас', 'перекраса', 'перекрасов'])}, тыкай:</span>
            ${card.variants
                .map(
                    v => `<button type="button" class="drop ${v.id === t.id ? 'is-on' : ''}" style="--c:${sanitizeHexColor(v.series?.variantColor || v.palette?.[2] || '#f2a7bd')}" data-act="variant" data-card="${esc(key)}" data-theme-id="${esc(v.id)}" title="${esc(v.series?.variantLabel || v.title)}" aria-label="${esc(v.series?.variantLabel || v.title)}"></button>`
                )
                .join('')}
            <span class="hand variants-now">${esc(t.series?.variantLabel || '')}</span>
        </div>`
        : '';
    const isMin = Boolean(t.features?.designStyle === 'minimal' || t.features?.minimalism);
    const plat = t.features?.platform || (t.features?.hasMobile === false ? 'desktop' : 'both');
    const platLabel = plat === 'desktop' ? 'только ПК' : plat === 'mobile' ? 'только телефон' : 'ПК + телефон';
    const tags = `<span class="tag">${isMin ? 'минималистичная' : 'детализированная'}</span><span class="tag">${esc(platLabel)}</span>`;
    const tilt = (((idx * 53) % 7) - 3) * 0.35;
    return `<article class="card ${opts.instant ? 'is-in' : ''}" data-card="${esc(key)}" data-reveal style="--i:${idx % 6}; --rest:${tilt.toFixed(2)}deg">
        <div class="card-paper" data-sketch="box" data-seed="${esc(key)}">
            <span class="tape tape-l"></span><span class="tape tape-r"></span>
            <button type="button" class="shot" data-act="open" data-theme-id="${esc(t.id)}" aria-label="Открыть превью «${esc(shortTitle(t))}» на весь экран">
                ${desktopSrc ? `<img class="shot-pc" src="${esc(desktopSrc)}" alt="" loading="lazy" decoding="async" />` : '<span class="shot-empty hand">без превью</span>'}
                ${mobileSrc ? `<span class="shot-phone"><img src="${esc(mobileSrc)}" alt="" loading="lazy" decoding="async" /></span>` : ''}
                <span class="shot-glare"></span>
                <span class="shot-zoom hand">на весь экран ⤢</span>
            </button>
            <div class="stamps">${stamps(t, media)}</div>
            <div class="card-body">
                <div class="card-top">
                    ${t.collection ? `<div class="sttg-card-collection">${esc(t.collection)}</div>` : ''}
                    <h3 class="card-title">${esc(themeTitle(t))}</h3>
                    <span class="author-group">
                        <button type="button" class="author-chip hand" data-act="author" data-author-id="${esc(t.author?.id || '')}">${esc(t.author?.handle || t.author?.name || '')}${t.author?.verified ? ' ✦' : ''}</button>
                        ${renderSiteChannelLinkHtml(t.author?.url, t.author?.channelTitle)}
                    </span>
                </div>
                ${dots}
                <p class="card-desc">${esc(t.description || '')}</p>
                <div class="card-meta">
                    <span class="palette">${pal}</span>
                    <span class="tags">${tags}</span>
                </div>
                <div class="card-actions card-actions-stats">
                    <button type="button" class="btn btn-ghost" data-act="open" data-theme-id="${esc(t.id)}">Смотреть</button>
                    ${t.files.themeJson ? `<a class="btn btn-rose" href="${esc(t.files.themeJson)}" download="${esc(t.stThemeName || t.slug)}.json" data-act="download" data-theme-id="${esc(t.id)}" data-sketch="box-light" data-seed="dl-${esc(key)}">${icoDownloadSvg()}<span>Скачать .json</span></a>` : ''}
                    <span class="size hand">${esc(formatByteSize(t.files.sizeBytes))}</span>
                </div>
                ${statsHtml(t)}
            </div>
        </div>
    </article>`;
}

function currentList() {
    const base = filterAndSortThemes(state.catalog.themes, { ...state.filters, color: 'all', style: 'all' }, { styleLabels: cats().styleLabels });
    const { colors, styles } = state.pick;
    return base.filter(t => {
        if (state.view === 'following' && !state.following.has(t.author?.id)) return false;
        if (colors.size && !(t.colors || []).some(c => colors.has(c))) return false;
        if (styles.size && !(t.styles || []).some(st => styles.has(st))) return false;
        return true;
    });
}

function currentCards() {
    return groupThemesIntoCards(currentList(), {
        allCatalogThemes: state.catalog.themes,
        expandSeries: state.filters.expandSeries,
        activeColor: state.pick.colors.size ? [...state.pick.colors][0] : 'all',
        selectedVariantBySeries: state.selected,
    });
}

function isFiltered() {
    const d = createDefaultFilters();
    const f = state.filters;
    return f.query.trim() || activeFilterCount() > 0 || f.animMode !== d.animMode || f.authorId !== 'all';
}

function renderGrid() {
    const grid = $('[data-grid]');
    const meta = $('[data-grid-meta]');
    if (!grid) return;
    const list = currentList();
    const cards = currentCards();
    const author = state.filters.authorId !== 'all' ? state.catalog.authors.find(a => a.id === state.filters.authorId) : null;
    if (meta) {
        meta.innerHTML = `<span>нашлось ${list.length} ${plural(list.length, ['тема', 'темы', 'тем'])}${author ? ` у ${esc(author.handle || author.name)}` : ''}</span>
            ${isFiltered() ? `<button type="button" class="link-btn hand" data-act="reset">сбросить всё ✕</button>` : ''}`;
    }
    if (!cards.length && state.view === 'following' && !state.following.size) {
        grid.innerHTML = `<div class="empty" data-art-host>
            <span class="sleepy"><img alt="" data-art="mascot-sleep" /><span class="zzz" aria-hidden="true"><i>z</i><i>z</i><i>Z</i></span></span>
            <div class="empty-fallback"><span data-doodle="heart" data-seed="empty-f"></span></div>
            <h3>Ты пока никого не отслеживаешь</h3>
            <p class="hand">загляни к авторам и нажми «отслеживать» — здесь соберутся только их темы</p>
            <a class="btn btn-rose" href="#authors" data-sketch="box" data-seed="empty-au">К авторам</a>
        </div>`;
    } else if (!cards.length) {
        grid.innerHTML = `<div class="empty" data-art-host>
            <span class="sleepy"><img alt="" data-art="mascot-sleep" /><span class="zzz" aria-hidden="true"><i>z</i><i>z</i><i>Z</i></span></span>
            <div class="empty-fallback"><span data-doodle="moon" data-seed="empty"></span><span class="zzz hand">z z z</span></div>
            <h3>Пусто. Лисичка уснула, пока искала…</h3>
            <p class="hand">попробуй другое слово или сбрось фильтры</p>
            <button type="button" class="btn btn-rose" data-act="reset" data-sketch="box" data-seed="empty-reset">Сбросить фильтры</button>
        </div>`;
    } else {
        grid.innerHTML =
            cards.map((c, i) => cardHtml(c, i)).join('') +
            `<a class="card card-cta" href="#submit" data-reveal style="--i:${cards.length % 6}; --rest:-0.8deg">
                <div class="cta-paper" data-sketch="box-hatch" data-seed="cta-card">
                    <span class="cta-env boil" data-doodle="envelope" data-seed="cta"></span>
                    <h3>Здесь может быть твоя тема</h3>
                    <p class="hand">нарисуй, пришли лисичке-боту — и она поселится в альбоме</p>
                    <span class="cta-go hand">как прислать <span data-arrow="[[0.02,0.4],[0.5,0.15],[0.98,0.55]]" data-w="70" data-h="26" data-seed="ctago"></span></span>
                </div>
            </a>`;
    }
    refreshDecor(grid);
}

function replaceCard(cardKey, origin) {
    const el = document.querySelector(`.card[data-card="${CSS.escape(cardKey)}"]`);
    const cards = currentCards();
    const idx = cards.findIndex(c => c.cardKey === cardKey);
    if (!el || idx < 0) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = cardHtml(cards[idx], idx, { instant: true });
    const next = wrap.firstElementChild;
    if (!next) return;
    if (origin) {
        next.style.setProperty('--ox', `${origin.x}px`);
        next.style.setProperty('--oy', `${origin.y}px`);
    }
    next.classList.add('swap');
    el.replaceWith(next);
    mountDoodles(next);
    next.querySelectorAll('[data-sketch]').forEach(s => s.classList.add('sk-on'));
    initSketches(next);
}

/* ---------- Авторы ---------- */

function renderAuthors() {
    const box = $('[data-authors]');
    if (!box) return;
    box.innerHTML = state.catalog.authors
        .map((a, i) => {
            const count = state.catalog.themes.filter(t => t.author?.id === a.id).length;
            const accent = sanitizeHexColor(a.accentColor, '#f2a7bd');
            const initial = esc(String(a.name || '?').trim().charAt(0).toUpperCase());
            const avatar = (a.id === 'slopi' && artUrl('persona-avatar')) || a.avatar;
            const followed = state.following.has(a.id);
            return `<article class="author" data-reveal style="--i:${i}; --acc:${accent}">
                <div class="author-paper" data-sketch="box" data-seed="au-${esc(a.id)}">
                    <span class="seal" data-sketch="circle-double" data-seed="seal-${esc(a.id)}">${avatar ? `<img src="${esc(avatar)}" alt="" />` : initial}</span>
                    <div class="author-body">
                        <h3>${esc(a.name)} ${a.verified ? '<span class="verified hand" title="Проверенный автор">✦ свои</span>' : ''}${a.isDemo ? '<span class="stamp stamp-demo">демо</span>' : ''}</h3>
                        <p class="hand author-role">${esc(a.role || '')}</p>
                        <p class="author-bio">${esc(a.bio || '')}</p>
                        <div class="author-actions">
                            <button type="button" class="btn btn-ghost btn-sm author-themes-btn" data-act="author" data-author-id="${esc(a.id)}"><span>${count} ${plural(count, ['тема', 'темы', 'тем'])}</span>${icoArrowRightSvg()}</button>
                            ${renderSiteChannelLinkHtml(a.url, a.channelTitle)}
                            <button type="button" class="follow ${followed ? 'is-on' : ''}" data-act="follow" data-author-id="${esc(a.id)}" aria-pressed="${followed}">${icoHeartSvg(followed)}<span>${followed ? 'отслеживаю' : 'отслеживать'}</span></button>
                        </div>
                    </div>
                </div>
            </article>`;
        })
        .join('');
    refreshDecor(box);
}

/* ---------- Переход к секции бота по #submit ---------- */

function scrollToSubmitIfHash() {
    if (!/^#submit\b/i.test(location.hash)) return;
    const target = $('#submit');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------- Быстрое мобильное меню разделов ---------- */

function isMobileNavOpen() {
    const menu = $('[data-mobile-nav]');
    return Boolean(menu && !menu.hidden);
}

function setMobileNavOpen(open) {
    const menu = $('[data-mobile-nav]');
    const btn = $('[data-act="toggle-mobile-nav"]');
    if (!menu || !btn) return;
    const next = Boolean(open);
    menu.hidden = !next;
    menu.classList.toggle('is-open', next);
    btn.classList.toggle('is-open', next);
    btn.setAttribute('aria-expanded', String(next));
}

/* ---------- Общие счётчики лайков и скачиваний ---------- */
// Адрес API счётчиков берётся из catalog.json → statsApiUrl.
// Уходит только id темы и случайный анонимный id браузера: ни ников, ни почты, ни IP в базе.

function clientId() {
    let id = store.get('themateka.client', '');
    if (typeof id !== 'string' || !/^[a-z0-9-]{16,64}$/i.test(id)) {
        id = globalThis.crypto?.randomUUID ? crypto.randomUUID() : Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10)).join('-');
        store.set('themateka.client', id);
    }
    return id;
}

function statsUrl(suffix = '') {
    return buildSafeStatsEndpoint(state.catalog.statsApiUrl, suffix, true);
}

async function loadStats() {
    const url = statsUrl();
    if (!url) return;
    try {
        const resp = await fetch(`${url}?client=${encodeURIComponent(clientId())}`, {
            cache: 'no-store',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        if (!data || typeof data.themes !== 'object') return;
        applyThemeStats(state.catalog.themes, data.themes, Array.isArray(data.liked) ? data.liked : []);
        state.statsOn = true;
        rerenderFilters();
        renderGrid();
    } catch {
        /* сервер спит — счётчики просто не показываем */
    }
}

function postStat(kind, body) {
    const url = statsUrl(`/${kind}`);
    if (!url) return Promise.resolve(null);
    return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, clientId: clientId() }),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        keepalive: true,
    })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null);
}

function paintLike(t) {
    document.querySelectorAll(`.like[data-theme-id="${CSS.escape(t.id)}"]`).forEach(b => {
        b.classList.toggle('is-liked', t.stats.liked);
        b.setAttribute('aria-pressed', String(t.stats.liked));
        const n = b.querySelector('.like-n');
        if (n) n.textContent = formatCount(t.stats.likes);
    });
}

async function toggleLike(id, el) {
    const t = themeById(id);
    if (!t?.stats) return;
    const want = !t.stats.liked;
    t.stats.liked = want;
    t.stats.likes = Math.max(0, t.stats.likes + (want ? 1 : -1));
    paintLike(t);
    if (want) {
        el?.classList.remove('pop');
        void el?.offsetWidth;
        el?.classList.add('pop');
    }
    const res = await postStat('like', { themeId: id, like: want });
    if (res && Number.isFinite(res.likes)) {
        t.stats.likes = res.likes;
        t.stats.liked = Boolean(res.liked);
        paintLike(t);
    }
}

function countDownload(id) {
    const t = themeById(id);
    if (!t) return;
    void postStat('download', { themeId: id }).then(res => {
        if (res && t.stats && Number.isFinite(res.downloads)) {
            t.stats.downloads = res.downloads;
            document.querySelectorAll(`.card[data-card] .like[data-theme-id="${CSS.escape(id)}"]`).forEach(b => {
                const dl = b.parentElement?.querySelector('.dl-n');
                if (dl) dl.innerHTML = `${icoDownloadSvg()}<span>${esc(formatCount(res.downloads))} ${plural(res.downloads, ['скачивание', 'скачивания', 'скачиваний'])}</span>`;
            });
        }
    });
}

/* ---------- События ---------- */

function themeById(id) {
    return state.catalog.themes.find(t => t.id === id);
}

function themeFamily(id) {
    const t = themeById(id);
    if (!t) return [];
    if (!t.series?.id) return [t];
    return state.catalog.themes.filter(x => x.series?.id === t.series.id).sort((a, b) => (a.series?.order || 0) - (b.series?.order || 0));
}

function openFromList(list, id, mode = 'desktop') {
    const idx = Math.max(0, list.findIndex(t => t.id === id));
    openLightbox(list, idx, mode, state.catalog.themes);
}

function scrollToGrid() {
    // мягко подводим к самим карточкам (чуть ниже фильтров), а не к началу раздела
    const grid = $('[data-grid]') || $('#showcase');
    if (!grid) return;
    const head = document.querySelector('.top')?.getBoundingClientRect().height || 64;
    const top = grid.getBoundingClientRect().top + scrollY - head - 70;
    if (Math.abs(top - scrollY) < 40) return;
    window.scrollTo({ top: Math.max(0, top), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

async function copyInstall() {
    const url = state.catalog.repoUrl || 'https://github.com/sloppyvrush/SillyTavern-Themateka';
    try {
        await navigator.clipboard.writeText(url);
        toast('Ссылка скопирована ✦ вставь в Extensions → Install extension');
    } catch {
        toast(url);
    }
}

document.addEventListener('click', e => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-mobile-nav-link]')) {
        setMobileNavOpen(false);
        return;
    }
    const el = target.closest('[data-act]');
    if (isMobileNavOpen() && !target.closest('[data-mobile-nav]') && el?.getAttribute('data-act') !== 'toggle-mobile-nav') {
        setMobileNavOpen(false);
    }
    if (!el) return;
    const act = el.getAttribute('data-act');
    const f = state.filters;
    switch (act) {
        case 'toggle-mobile-nav':
            setMobileNavOpen(!isMobileNavOpen());
            break;
        case 'copy-install':
            e.preventDefault();
            void copyInstall();
            break;
        case 'toggle-howto': {
            const box = $('[data-howto]');
            if (box) {
                box.hidden = !box.hidden;
                if (!box.hidden) refreshDecor(box);
            }
            break;
        }
        case 'pick-color':
        case 'pick-style': {
            const set = act === 'pick-color' ? state.pick.colors : state.pick.styles;
            const v = el.getAttribute(act === 'pick-color' ? 'data-color' : 'data-style') || '';
            if (!v) break;
            if (set.has(v)) set.delete(v);
            else set.add(v);
            rerenderFilters();
            renderGrid();
            break;
        }
        case 'anim-static':
            f.animMode = f.animMode === 'static' ? 'all' : 'static';
            rerenderFilters();
            renderGrid();
            break;
        case 'anim-on':
            f.animMode = f.animMode === 'animated' ? 'all' : 'animated';
            rerenderFilters();
            renderGrid();
            break;
        case 'design-minimal':
            f.designMode = f.designMode === 'minimal' ? 'all' : 'minimal';
            rerenderFilters();
            renderGrid();
            break;
        case 'design-detailed':
            f.designMode = f.designMode === 'detailed' ? 'all' : 'detailed';
            rerenderFilters();
            renderGrid();
            break;
        case 'plat-desktop':
            f.platformMode = f.platformMode === 'desktop' ? 'all' : 'desktop';
            rerenderFilters();
            renderGrid();
            break;
        case 'plat-mobile':
            f.platformMode = f.platformMode === 'mobile' ? 'all' : 'mobile';
            rerenderFilters();
            renderGrid();
            break;
        case 'plat-both':
            f.platformMode = f.platformMode === 'both' ? 'all' : 'both';
            rerenderFilters();
            renderGrid();
            break;
        case 'splash':
            f.onlySplash = !f.onlySplash;
            rerenderFilters();
            renderGrid();
            break;
        case 'mobile':
            f.onlyMobile = !f.onlyMobile;
            rerenderFilters();
            renderGrid();
            break;
        case 'expand':
            f.expandSeries = !f.expandSeries;
            rerenderFilters();
            renderGrid();
            break;
        case 'sort':
            f.sortBy = el.getAttribute('data-sort-id') || 'newest';
            rerenderFilters();
            renderGrid();
            break;
        case 'view':
            state.view = el.getAttribute('data-view') === 'following' ? 'following' : 'all';
            rerenderFilters();
            renderGrid();
            break;
        case 'toggle-panel':
            state.panelOpen = !state.panelOpen;
            rerenderFilters();
            break;
        case 'reset': {
            const keep = { sortBy: f.sortBy, expandSeries: f.expandSeries };
            state.filters = { ...createDefaultFilters(), ...keep };
            state.pick.colors.clear();
            state.pick.styles.clear();
            rerenderFilters();
            renderGrid();
            break;
        }
        case 'author':
            f.authorId = el.getAttribute('data-author-id') || 'all';
            state.view = 'all';
            rerenderFilters();
            renderGrid();
            scrollToGrid();
            break;
        case 'follow': {
            const id = el.getAttribute('data-author-id') || '';
            if (!ID_RE.test(id)) break;
            const on = !state.following.has(id);
            if (on) state.following.add(id);
            else state.following.delete(id);
            store.set('themateka.following', [...state.following]);
            el.classList.toggle('is-on', on);
            el.setAttribute('aria-pressed', String(on));
            el.innerHTML = `${icoHeartSvg(on)}<span>${on ? 'отслеживаю' : 'отслеживать'}</span>`;
            if (on) toast('Теперь его темы будут во вкладке «мои авторы» ✦');
            rerenderFilters();
            if (state.view === 'following') renderGrid();
            break;
        }
        case 'like':
            void toggleLike(el.getAttribute('data-theme-id') || '', el);
            break;
        case 'download':
            countDownload(el.getAttribute('data-theme-id') || '');
            break;
        case 'variant': {
            const key = el.getAttribute('data-card') || '';
            const id = el.getAttribute('data-theme-id') || '';
            const sid = themeById(id)?.series?.id;
            if (sid) {
                state.selected[sid] = id;
                const card = el.closest('.card');
                const shot = card?.querySelector('.shot');
                let origin = null;
                if (shot) {
                    const r1 = shot.getBoundingClientRect();
                    const r2 = el.getBoundingClientRect();
                    origin = { x: Math.round(r2.left + r2.width / 2 - r1.left), y: Math.round(r2.top + r2.height / 2 - r1.top) };
                }
                replaceCard(key, origin);
            }
            break;
        }
        case 'open': {
            // листаются только картинки этой темы: её ПК/телефон/мульти-превью, заставка и перекрасы той же серии
            const id = el.getAttribute('data-theme-id') || '';
            const mode = el.getAttribute('data-tab') === 'splash' ? 'splash' : el.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop';
            openFromList(themeFamily(id), id, mode);
            break;
        }
        case 'ribbon-open': {
            const id = el.getAttribute('data-theme-id') || '';
            openFromList(themeFamily(id), id, 'desktop');
            break;
        }
    }
});

window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && isMobileNavOpen()) {
        setMobileNavOpen(false);
        $('[data-act="toggle-mobile-nav"]')?.focus();
    }
});

window.addEventListener('resize', () => {
    if (window.innerWidth > 760 && isMobileNavOpen()) {
        setMobileNavOpen(false);
    }
});

/** Для полноэкранного листания разворачиваем серии: каждый перекрас — отдельный слайд. */
function expandForLightbox(cards) {
    const out = [];
    for (const c of cards) {
        if (c.kind === 'series') {
            const first = c.activeTheme;
            out.push(first, ...c.variants.filter(v => v.id !== first.id));
        } else {
            out.push(c.activeTheme);
        }
    }
    return out;
}

let searchTimer = 0;
document.addEventListener('input', e => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.matches('[data-search]') && t instanceof HTMLInputElement) {
        state.filters.query = t.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(renderGrid, 140);
    }
});

/* Наклон карточки за курсором */
document.addEventListener(
    'pointermove',
    e => {
        if (e.pointerType !== 'mouse') return;
        const t = e.target;
        if (!(t instanceof Element)) return;
        const shot = t.closest('.shot');
        const card = shot?.closest('.card');
        if (!card) return;
        const r = shot.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5;
        const y = (e.clientY - r.top) / r.height - 0.5;
        card.style.setProperty('--rx', `${(-y * 7).toFixed(2)}deg`);
        card.style.setProperty('--ry', `${(x * 9).toFixed(2)}deg`);
        card.style.setProperty('--gx', `${((x + 0.5) * 100).toFixed(1)}%`);
        card.style.setProperty('--gy', `${((y + 0.5) * 100).toFixed(1)}%`);
    },
    { passive: true }
);
document.addEventListener(
    'pointerout',
    e => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        const shot = t.closest('.shot');
        if (!shot || (e.relatedTarget instanceof Node && shot.contains(e.relatedTarget))) return;
        const card = shot.closest('.card');
        card?.style.removeProperty('--rx');
        card?.style.removeProperty('--ry');
    },
    { passive: true }
);

/* ---------- Запуск ---------- */

/* ---------- Заставка ---------- */
// Показывается на каждом открытии и обновлении. Уходит, когда и анимация доиграла (~4,7 с),
// и каталог загрузился; клик, тап или любая клавиша пропускают её сразу.
const splash = (() => {
    const el = document.querySelector('[data-splash]');
    const root = document.documentElement;
    let ready = false;
    let played = false;
    let gone = false;
    const calm = root.classList.contains('splash-calm');
    const close = () => {
        if (!el || gone) return;
        gone = true;
        el.classList.add('is-out');
        root.classList.add('splash-done');
        removeEventListener('keydown', onKey, true);
        setTimeout(() => el.remove(), 650);
        if (/^#submit\b/i.test(location.hash)) {
            requestAnimationFrame(scrollToSubmitIfHash);
        }
    };
    const tryClose = () => {
        if (ready && played) close();
    };
    const skip = () => {
        if (!el || gone) return;
        el.classList.add('is-skipping');
        setTimeout(close, 180);
    };
    function onKey(e) {
        if (e.key === 'Tab') return;
        skip();
    }
    if (!el || !root.classList.contains('splash-on')) {
        el?.remove();
        root.classList.add('splash-done');
        return { ready() {} };
    }
    el.addEventListener('click', skip);
    el.addEventListener('touchstart', skip, { passive: true });
    addEventListener('keydown', onKey, true);
    setTimeout(() => {
        played = true;
        tryClose();
    }, calm ? 1200 : 4500);
    setTimeout(close, 9000); // страховка, если каталог совсем не грузится
    return {
        ready() {
            ready = true;
            tryClose();
        },
    };
})();

function hideSplash() {
    splash.ready();
}


async function boot() {
    mountDoodles(document);
    initSketches(document);
    initFx({ say, toast });
    initLightbox({ onSecret: registerSecret });
    await loadArt();
    try {
        const resp = await fetch('./catalog.json', { cache: 'no-cache' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        state.catalog = normalizeCatalog(await resp.json(), './', { allowLocalHttp: true });
    } catch (err) {
        toast(`Не удалось загрузить каталог: ${err?.message || err}`);
    }
    document.querySelectorAll('[data-ref="bot"]').forEach(a => {
        const u = sanitizeUrl(state.catalog.botUrl || '');
        if (u) a.setAttribute('href', u);
    });
    document.querySelectorAll('[data-ref="repo"]').forEach(a => {
        const u = sanitizeUrl(state.catalog.repoUrl || '');
        if (u) a.setAttribute('href', u);
    });
    setLightboxLabels(cats().styleLabels);
    setLightboxCatalogThemes(state.catalog.themes);
    renderStats();
    renderRibbon();
    renderFilters();
    renderGrid();
    renderAuthors();
    revealIn(document);
    void loadStats();
    hideSplash();

    if (/^#submit\b/i.test(location.hash)) {
        requestAnimationFrame(scrollToSubmitIfHash);
    }
    addEventListener('hashchange', scrollToSubmitIfHash);

    // Прямая ссылка на тему: #theme=<id>&frame=mobile или &tab=splash
    const m = /theme=([a-z0-9_-]+)/i.exec(location.hash);
    if (m && themeById(m[1])) {
        const mode = /tab=splash/.test(location.hash) ? 'splash' : /frame=mobile/.test(location.hash) ? 'mobile' : 'desktop';
        openFromList(themeFamily(m[1]), m[1], mode);
    }
}

void boot();
