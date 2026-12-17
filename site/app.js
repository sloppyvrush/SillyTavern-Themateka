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
} from './lib/catalog-core.js';
import { initSketches } from './js/sketch.js';
import { mountDoodles, doodle } from './js/doodles.js';
import { loadArt, applyArt, artUrl } from './js/art.js';
import { initLightbox, openLightbox, setLightboxLabels } from './js/lightbox.js';
import { initFx, toast, say, revealIn, registerSecret } from './js/fx.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = escapeHtml;

const state = {
    catalog: { authors: [], themes: [] },
    filters: createDefaultFilters(),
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
    const series = new Set(themes.filter(t => t.series?.id).map(t => t.series.id));
    const repaints = themes.filter(t => t.series?.id).length;
    const ul = $('[data-stats]');
    if (!ul) return;
    ul.innerHTML = `
        <li><b data-sketch="circle" data-seed="st-a">${themes.length}</b> ${plural(themes.length, ['тема', 'темы', 'тем'])}</li>
        <li><b data-sketch="circle" data-seed="st-b">${authors}</b> ${plural(authors, ['автор', 'автора', 'авторов'])}</li>
        <li><b data-sketch="circle" data-seed="st-c">${repaints}</b> ${plural(repaints, ['перекрас', 'перекраса', 'перекрасов'])} в ${series.size} ${plural(series.size, ['серии', 'сериях', 'сериях'])}</li>`;
    refreshDecor(ul);
}

/* ---------- Лента ---------- */

function renderRibbon() {
    const track = $('[data-ribbon]');
    if (!track) return;
    const list = filterAndSortThemes(state.catalog.themes, createDefaultFilters());
    if (!list.length) {
        track.innerHTML = '';
        return;
    }
    const items = list
        .map((t, i) => {
            const mobile = i % 3 === 2 && t.files.previewMobile;
            const src = mobile ? t.files.previewMobile : t.files.previewDesktop;
            if (!src) return '';
            const rot = (((i * 37) % 9) - 4) * 0.9;
            return `<button type="button" class="pol ${mobile ? 'pol-m' : ''}" style="--rot:${rot.toFixed(1)}deg" data-act="ribbon-open" data-theme-id="${esc(t.id)}" data-frame="${mobile ? 'mobile' : 'desktop'}">
                <span class="tape" style="--tr:${(rot * -3).toFixed(0)}deg"></span>
                <img src="${esc(src)}" alt="${esc(shortTitle(t))}" loading="lazy" decoding="async" />
                <span class="pol-cap hand">${esc(shortTitle(t))}</span>
            </button>`;
        })
        .join('');
    track.innerHTML = `<div class="ribbon-row">${items}</div><div class="ribbon-row" aria-hidden="true">${items}</div>`;
    track.querySelectorAll('.ribbon-row[aria-hidden] button').forEach(b => b.setAttribute('tabindex', '-1'));
}

/* ---------- Фильтры ---------- */

function renderFilters() {
    const box = $('[data-filters]');
    if (!box) return;
    const f = state.filters;
    const colors = COLOR_FILTERS.map(
        c => `<button type="button" class="blob-btn ${f.color === c.id ? 'is-on' : ''}" data-act="color" data-color="${esc(c.id)}" title="${esc(c.label)}" aria-pressed="${f.color === c.id}">
            <span class="blob" style="--sw:${esc(c.swatch)}"></span>
            <span class="blob-label hand">${esc(c.label)}</span>
            ${f.color === c.id ? `<span class="blob-ring" data-sketch="circle" data-seed="c-${esc(c.id)}"></span>` : ''}
        </button>`
    ).join('');
    const styles = cats().styleFilters.map(
        s => `<button type="button" class="chip ${f.style === s.id ? 'is-on' : ''}" data-act="style" data-style="${esc(s.id)}" aria-pressed="${f.style === s.id}">${esc(s.label)}${f.style === s.id ? `<span class="chip-ring" data-sketch="box-light" data-seed="s-${esc(s.id)}"></span>` : ''}</button>`
    ).join('');
    const tog = (act, on, label) =>
        `<button type="button" class="tog ${on ? 'is-on' : ''}" data-act="${act}" aria-pressed="${on}"><span class="tog-box" data-sketch="box-light" data-seed="${act}">${on ? '<span class="tog-check">✓</span>' : ''}</span>${label}</button>`;
    const sort = SORT_OPTIONS.map(o => `<option value="${esc(o.id)}" ${f.sortBy === o.id ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
    box.innerHTML = `
        <label class="search">
            <span class="search-ico" aria-hidden="true">${doodle('spiral', 'search')}</span>
            <input type="search" data-search placeholder="поиск: «потоскуем», @Sloppy, зима, готика…" value="${esc(f.query)}" autocomplete="off" />
            <span class="search-line" data-sketch="line" data-seed="search"></span>
        </label>
        <div class="filter-row colors" role="group" aria-label="Цвет">${colors}</div>
        <div class="filter-row styles" role="group" aria-label="Стиль">${styles}</div>
        <div class="filter-row toggles">
            ${tog('anim-static', f.animMode === 'static', 'без анимаций')}
            ${tog('anim-on', f.animMode === 'animated', 'с анимациями')}
            ${tog('splash', f.onlySplash, 'с заставкой')}
            ${tog('expand', f.expandSeries, 'развернуть перекрасы')}
            <label class="sort hand">сортировка:
                <select data-sort>${sort}</select>
            </label>
        </div>`;
    refreshDecor(box);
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
                <div class="card-actions">
                    <button type="button" class="btn btn-ghost" data-act="open" data-theme-id="${esc(t.id)}">Смотреть</button>
                    ${t.files.themeJson ? `<a class="btn btn-rose" href="${esc(t.files.themeJson)}" download="${esc(t.stThemeName || t.slug)}.json" data-sketch="box-light" data-seed="dl-${esc(key)}">Скачать .json</a>` : ''}
                    <span class="size hand">${esc(formatByteSize(t.files.sizeBytes))}</span>
                </div>
            </div>
        </div>
    </article>`;
}

function currentList() {
    return filterAndSortThemes(state.catalog.themes, state.filters, { styleLabels: cats().styleLabels });
}

function currentCards() {
    return groupThemesIntoCards(currentList(), {
        allCatalogThemes: state.catalog.themes,
        expandSeries: state.filters.expandSeries,
        activeColor: state.filters.color,
        selectedVariantBySeries: state.selected,
    });
}

function isFiltered() {
    const d = createDefaultFilters();
    const f = state.filters;
    return f.query.trim() || f.color !== d.color || f.style !== d.style || f.animMode !== d.animMode || f.onlySplash || f.authorId !== 'all';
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
    if (!cards.length) {
        grid.innerHTML = `<div class="empty" data-art-host>
            <img alt="" data-art="mascot-sleep" />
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

/* ---------- События ---------- */

function themeById(id) {
    return state.catalog.themes.find(t => t.id === id);
}

function openFromList(list, id, frame = 'desktop') {
    const idx = Math.max(0, list.findIndex(t => t.id === id));
    openLightbox(list, idx, frame);
}

function scrollToGrid() {
    $('#showcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
        case 'color':
            f.color = el.getAttribute('data-color') || 'all';
            renderFilters();
            renderGrid();
            break;
        case 'style':
            f.style = el.getAttribute('data-style') || 'all';
            renderFilters();
            renderGrid();
            break;
        case 'anim-static':
            f.animMode = f.animMode === 'static' ? 'all' : 'static';
            renderFilters();
            renderGrid();
            break;
        case 'anim-on':
            f.animMode = f.animMode === 'animated' ? 'all' : 'animated';
            renderFilters();
            renderGrid();
            break;
        case 'splash':
            f.onlySplash = !f.onlySplash;
            renderFilters();
            renderGrid();
            break;
        case 'expand':
            f.expandSeries = !f.expandSeries;
            renderFilters();
            renderGrid();
            break;
        case 'reset':
            state.filters = createDefaultFilters();
            renderFilters();
            renderGrid();
            break;
        case 'author':
            f.authorId = el.getAttribute('data-author-id') || 'all';
            renderFilters();
            renderGrid();
            scrollToGrid();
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
            const id = el.getAttribute('data-theme-id') || '';
            const list = state.filters.expandSeries ? currentList() : expandForLightbox(currentCards());
            openFromList(list, id, 'desktop');
            break;
        }
        case 'ribbon-open': {
            const id = el.getAttribute('data-theme-id') || '';
            openFromList(filterAndSortThemes(state.catalog.themes, createDefaultFilters()), id, el.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop');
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
    if (t.matches('[data-sort]') && t instanceof HTMLSelectElement) {
        state.filters.sortBy = t.value;
        renderGrid();
        return;
    }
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

    // Прямая ссылка на тему: #theme=<id>&frame=mobile
    const m = /theme=([a-z0-9_-]+)/i.exec(location.hash);
    if (m && themeById(m[1])) {
        const frame = /frame=mobile/.test(location.hash) ? 'mobile' : 'desktop';
        openFromList(filterAndSortThemes(state.catalog.themes, createDefaultFilters()), m[1], frame);
    }
}

void boot();
