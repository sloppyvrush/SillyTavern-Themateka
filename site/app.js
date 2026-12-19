// Тематека · веб-витрина «Ночная мастерская».
// Свой дизайн сайта, отдельный от витрины внутри таверны. Данные и безопасность — общие:
// ./lib/security.js (санитизация каталога) и ./lib/catalog-core.js (фильтры, серии, theme-pack).

import { normalizeCatalog, sanitizeStThemeObject, escapeHtml, sanitizeHexColor, sanitizeUrl } from './lib/security.js';
import {
    COLOR_FILTERS,
    SORT_OPTIONS,
    resolveCatalogCategories,
    renderCreatorChannelLinkHtml,
    createDefaultFilters,
    filterAndSortThemes,
    groupThemesIntoCards,
    buildCreatorThemePack,
    formatByteSize,
    applyThemeStats,
    formatCount,
} from './lib/catalog-core.js';
import { initSketches } from './js/sketch.js';
import { mountDoodles, doodle } from './js/doodles.js';
import { loadArt, applyArt, artUrl } from './js/art.js';
import { initLightbox, openLightbox, setLightboxLabels } from './js/lightbox.js';
import { initFx, toast, say, revealIn, registerSecret } from './js/fx.js';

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
    draft: {
        title: '',
        description: '',
        authorName: '',
        authorHandle: '',
        authorUrl: '',
        styles: ['art'],
        suggestedCategory: '',
        colors: ['dark'],
        animated: false,
        minimalism: false,
        stTheme: null,
        stLabel: '',
        previewDesktopDataUrl: '',
        previewMobileDataUrl: '',
        wallpaperDesktop: null,
        wallpaperMobile: null,
    },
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
            const src = t.files.previewDesktop || t.files.previewMobile;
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
    return state.pick.colors.size + state.pick.styles.size + (f.animMode !== 'all' ? 1 : 0) + (f.onlySplash ? 1 : 0) + (f.onlyMobile ? 1 : 0);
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
    const colorsHtml = COLOR_FILTERS.filter(c => c.id !== 'all')
        .map(c => box('pick-color', state.pick.colors.has(c.id), c.label, `data-color="${esc(c.id)}"`, `<span class="mini-blob" style="--sw:${esc(c.swatch)}"></span>`))
        .join('');
    const stylesHtml = cats()
        .styleFilters.filter(s => s.id !== 'all')
        .map(s => box('pick-style', state.pick.styles.has(s.id), s.label, `data-style="${esc(s.id)}"`))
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
                <fieldset class="fp-group">
                    <legend class="hand">категории</legend>
                    <div class="fp-boxes">${stylesHtml}</div>
                </fieldset>
                <fieldset class="fp-group fp-row">
                    <legend class="hand">движение и детали</legend>
                    <div class="fp-boxes">
                        ${box('anim-static', f.animMode === 'static', 'без анимаций')}
                        ${box('anim-on', f.animMode === 'animated', 'с анимациями')}
                        ${box('splash', f.onlySplash, 'с экраном загрузки')}
                        ${box('mobile', f.onlyMobile, 'есть версия для телефона')}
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

function stamps(t) {
    const out = [];
    if (t.isNew) out.push('<span class="stamp stamp-new">новинка!</span>');
    if (t.features?.hasSplash) out.push('<span class="stamp">заставка</span>');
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
        <span class="dl-n hand" title="Скачиваний">⬇ ${esc(formatCount(t.stats.downloads))} ${plural(t.stats.downloads, ['скачивание', 'скачивания', 'скачиваний'])}</span>
    </div>`;
}

function cardHtml(card, idx, opts = {}) {
    const t = card.activeTheme;
    const key = card.cardKey;
    const series = card.kind === 'series';
    const pal = (t.palette || []).slice(0, 6).map(c => `<span class="dab" style="--c:${sanitizeHexColor(c)}"></span>`).join('');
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
    const labels = cats().styleLabels;
    const tags = (t.styles || []).slice(0, 3).map(s => `<span class="tag">${esc(labels[s] || s)}</span>`).join('');
    const tilt = (((idx * 53) % 7) - 3) * 0.35;
    return `<article class="card ${opts.instant ? 'is-in' : ''}" data-card="${esc(key)}" data-reveal style="--i:${idx % 6}; --rest:${tilt.toFixed(2)}deg">
        <div class="card-paper" data-sketch="box" data-seed="${esc(key)}">
            <span class="tape tape-l"></span><span class="tape tape-r"></span>
            <button type="button" class="shot" data-act="open" data-theme-id="${esc(t.id)}" aria-label="Открыть превью «${esc(shortTitle(t))}» на весь экран">
                ${t.files.previewDesktop ? `<img class="shot-pc" src="${esc(t.files.previewDesktop)}" alt="" loading="lazy" decoding="async" />` : '<span class="shot-empty hand">без превью</span>'}
                ${t.files.previewMobile ? `<span class="shot-phone"><img src="${esc(t.files.previewMobile)}" alt="" loading="lazy" decoding="async" /></span>` : ''}
                <span class="shot-glare"></span>
                <span class="shot-zoom hand">на весь экран ⤢</span>
            </button>
            <div class="stamps">${stamps(t)}</div>
            <div class="card-body">
                <div class="card-top">
                    <h3 class="card-title">${esc(themeTitle(t))}</h3>
                    <span class="author-group">
                        <button type="button" class="author-chip hand" data-act="author" data-author-id="${esc(t.author?.id || '')}">${esc(t.author?.handle || t.author?.name || '')}${t.author?.verified ? ' ✦' : ''}</button>
                        ${renderCreatorChannelLinkHtml(t.author?.url, t.author?.channelTitle)}
                    </span>
                </div>
                ${dots}
                <p class="card-desc">${esc(t.description || '')}</p>
                <div class="card-meta">
                    <span class="palette">${pal}</span>
                    <span class="tags">${tags}</span>
                </div>
                ${statsHtml(t)}
                <div class="card-actions">
                    <button type="button" class="btn btn-ghost" data-act="open" data-theme-id="${esc(t.id)}">Смотреть</button>
                    ${t.files.themeJson ? `<a class="btn btn-rose" href="${esc(t.files.themeJson)}" download="${esc(t.stThemeName || t.slug)}.json" data-act="download" data-theme-id="${esc(t.id)}" data-sketch="box-light" data-seed="dl-${esc(key)}">Скачать .json</a>` : ''}
                    <span class="size hand">${esc(formatByteSize(t.files.sizeBytes))}</span>
                </div>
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
            <h3>Ты пока ни за кем не следишь</h3>
            <p class="hand">загляни к авторам и нажми «следить» — здесь соберутся только их темы</p>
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
            return `<article class="author" data-reveal style="--i:${i}; --acc:${accent}">
                <div class="author-paper" data-sketch="box" data-seed="au-${esc(a.id)}">
                    <span class="seal" data-sketch="circle-double" data-seed="seal-${esc(a.id)}">${avatar ? `<img src="${esc(avatar)}" alt="" />` : initial}</span>
                    <div class="author-body">
                        <h3>${esc(a.name)} ${a.verified ? '<span class="verified hand" title="Проверенный автор">✦ свои</span>' : ''}${a.isDemo ? '<span class="stamp stamp-demo">демо</span>' : ''}</h3>
                        <p class="hand author-role">${esc(a.role || '')}</p>
                        <p class="author-bio">${esc(a.bio || '')}</p>
                        <div class="author-actions">
                            <button type="button" class="btn btn-ghost btn-sm" data-act="author" data-author-id="${esc(a.id)}">${count} ${plural(count, ['тема', 'темы', 'тем'])} →</button>
                            ${renderCreatorChannelLinkHtml(a.url, a.channelTitle)}
                            <button type="button" class="follow ${state.following.has(a.id) ? 'is-on' : ''}" data-act="follow" data-author-id="${esc(a.id)}" aria-pressed="${state.following.has(a.id)}">${state.following.has(a.id) ? '♥ слежу' : '♡ следить'}</button>
                        </div>
                    </div>
                </div>
            </article>`;
        })
        .join('');
    refreshDecor(box);
}

/* ---------- Сборщик theme-pack.json ---------- */

const PACK_COLORS = COLOR_FILTERS.filter(c => c.id !== 'all');

function renderPacker() {
    const body = $('[data-packer-body]');
    if (!body) return;
    const d = state.draft;
    const field = (key, label, ph, area = false) =>
        `<label class="fld"><span class="hand">${label}</span>${area ? `<textarea data-draft="${key}" rows="3" placeholder="${esc(ph)}">${esc(d[key])}</textarea>` : `<input data-draft="${key}" value="${esc(d[key])}" placeholder="${esc(ph)}" />`}</label>`;
    const file = (kind, label, done) =>
        `<label class="file ${done ? 'is-done' : ''}"><input type="file" data-file="${kind}" accept="${kind === 'st-theme-json' ? '.json,application/json' : 'image/*'}" /><span>${done ? '✓ ' : '+ '}${label}</span></label>`;
    body.innerHTML = `
        <div class="packer-grid">
            ${field('title', 'Название', 'Моя уютная тема')}
            ${field('authorName', 'Имя автора', 'Как тебя подписать')}
            ${field('authorHandle', 'Ник', '@creator')}
            ${field('authorUrl', 'ТГ-канал', '@канал или https://t.me/…')}
        </div>
        ${field('suggestedCategory', 'Своя категория, если нет в списке', 'например: «Космос»')}
        ${field('description', 'Пара слов о теме', 'Настроение, детали, для каких чатов', true)}
        <div class="packer-files">
            ${file('st-theme-json', d.stLabel || 'JSON темы', Boolean(d.stTheme))}
            ${file('preview-desktop', 'превью ПК', Boolean(d.previewDesktopDataUrl))}
            ${file('preview-mobile', 'превью телефон', Boolean(d.previewMobileDataUrl))}
            ${file('wallpaper-desktop', 'обои ПК', Boolean(d.wallpaperDesktop))}
            ${file('wallpaper-mobile', 'обои телефон', Boolean(d.wallpaperMobile))}
        </div>
        <div class="packer-chips"><span class="hand">цвета:</span>${PACK_COLORS.map(c => `<button type="button" class="chip ${d.colors.includes(c.id) ? 'is-on' : ''}" data-act="draft-color" data-color="${esc(c.id)}">${esc(c.label)}</button>`).join('')}</div>
        <div class="packer-chips"><span class="hand">категория:</span>${cats().categories.map(s => `<button type="button" class="chip ${d.styles.includes(s.id) ? 'is-on' : ''}" data-act="draft-style" data-style="${esc(s.id)}">${esc(s.label)}</button>`).join('')}</div>
        <div class="packer-chips">
            <button type="button" class="chip ${d.animated ? 'is-on' : ''}" data-act="draft-bool" data-field="animated">есть анимации</button>
            <button type="button" class="chip ${d.minimalism ? 'is-on' : ''}" data-act="draft-bool" data-field="minimalism">минимализм</button>
        </div>
        <button type="button" class="btn btn-rose" data-act="export-pack">Скачать theme-pack.json</button>
        <p class="hand packer-note">файл потом просто отправь боту — он всё проверит сам</p>`;
}

function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
        fr.onerror = () => reject(new Error('не получилось прочитать файл'));
        fr.readAsDataURL(file);
    });
}

/* ---------- Общие счётчики ♥ и ⬇ ---------- */
// Сервер — server-and-bot (тот же, что принимает темы). Адрес берётся из catalog.json → statsApiUrl.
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
    const base = String(state.catalog.statsApiUrl || '').replace(/\/+$/, '');
    return base ? base + suffix : '';
}

async function loadStats() {
    const url = statsUrl();
    if (!url) return;
    try {
        const resp = await fetch(`${url}?client=${encodeURIComponent(clientId())}`, { cache: 'no-store', credentials: 'omit' });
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
                if (dl) dl.textContent = `⬇ ${formatCount(res.downloads)} ${plural(res.downloads, ['скачивание', 'скачивания', 'скачиваний'])}`;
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

function openFromList(list, id, frame = 'desktop') {
    const idx = Math.max(0, list.findIndex(t => t.id === id));
    openLightbox(list, idx, frame);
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
    const el = target.closest('[data-act]');
    if (!el) return;
    const act = el.getAttribute('data-act');
    const f = state.filters;
    switch (act) {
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
            el.textContent = on ? '♥ слежу' : '♡ следить';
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
            // листаются только картинки этой темы: её ПК/телефон и перекрасы той же серии
            const id = el.getAttribute('data-theme-id') || '';
            openFromList(themeFamily(id), id, el.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop');
            break;
        }
        case 'ribbon-open': {
            const id = el.getAttribute('data-theme-id') || '';
            openFromList(themeFamily(id), id, 'desktop');
            break;
        }
        case 'draft-color':
        case 'draft-style': {
            const isColor = act === 'draft-color';
            const arr = isColor ? state.draft.colors : state.draft.styles;
            const v = el.getAttribute(isColor ? 'data-color' : 'data-style') || '';
            const i = arr.indexOf(v);
            if (i >= 0 && arr.length > 1) arr.splice(i, 1);
            else if (i < 0 && v) arr.push(v);
            renderPacker();
            break;
        }
        case 'draft-bool': {
            const fld = el.getAttribute('data-field');
            if (fld === 'animated' || fld === 'minimalism') state.draft[fld] = !state.draft[fld];
            renderPacker();
            break;
        }
        case 'export-pack': {
            if (!state.draft.stTheme) {
                toast('Сначала добавь JSON своей темы из таверны');
                break;
            }
            const { pack } = buildCreatorThemePack(state.draft);
            const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${pack.meta.slug}-theme-pack.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            toast(`Готово: ${pack.meta.slug}-theme-pack.json — теперь отправь его боту ✦`);
            break;
        }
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
        return;
    }
    const key = t.getAttribute('data-draft');
    if (key && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) {
        state.draft[key] = t.value;
    }
});

document.addEventListener('change', async e => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    const kind = t.getAttribute('data-file');
    if (!kind || !(t instanceof HTMLInputElement) || !t.files?.[0]) return;
    const file = t.files[0];
    try {
        if (kind === 'st-theme-json') {
            const parsed = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
            const { theme } = sanitizeStThemeObject(parsed, file.name.replace(/\.json$/i, ''));
            state.draft.stTheme = theme;
            state.draft.stLabel = file.name;
            if (!state.draft.title) state.draft.title = theme.name;
        } else if (kind === 'preview-desktop') state.draft.previewDesktopDataUrl = await readAsDataUrl(file);
        else if (kind === 'preview-mobile') state.draft.previewMobileDataUrl = await readAsDataUrl(file);
        else if (kind === 'wallpaper-desktop') state.draft.wallpaperDesktop = { name: file.name, dataUrl: await readAsDataUrl(file) };
        else if (kind === 'wallpaper-mobile') state.draft.wallpaperMobile = { name: file.name, dataUrl: await readAsDataUrl(file) };
        renderPacker();
    } catch (err) {
        toast(`Ошибка чтения файла: ${err?.message || err}`);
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
        setTimeout(() => el.remove(), 1100);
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
    }, calm ? 1200 : 4700);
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
    renderPacker();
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
    renderStats();
    renderRibbon();
    renderFilters();
    renderGrid();
    renderAuthors();
    revealIn(document);
    void loadStats();
    hideSplash();

    // Прямая ссылка на тему: #theme=<id>&frame=mobile
    const m = /theme=([a-z0-9_-]+)/i.exec(location.hash);
    if (m && themeById(m[1])) {
        const frame = /frame=mobile/.test(location.hash) ? 'mobile' : 'desktop';
        openFromList(themeFamily(m[1]), m[1], frame);
    }
}

void boot();
