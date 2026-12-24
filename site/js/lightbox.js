// Полноэкранный просмотр превью и заставки: лента всех превью темы (стрелки, свайп, счётчик «2 / 5»),
// отдельная вкладка «Заставка» (видео mp4/webm с preload="metadata" или картинка), поворот на телефоне, лупа, перекрасы серии.

import { escapeHtml as esc, sanitizeHexColor } from '../lib/security.js';
import {
    STYLE_LABELS,
    PREVIEW_KIND_LABELS,
    formatByteSize,
    getThemeMedia,
    renderPreviewMediaHtml,
    getThemePaletteEntries,
} from '../lib/catalog-core.js';
import { arrowSvg } from './doodles.js';
import { initSketches } from './sketch.js';
import { icoDownloadSvg, renderSiteChannelLinkHtml } from './ui-icons.js';

let root = null;
let list = [];
let catalogThemes = [];
let index = 0;
let tab = 'previews'; // 'previews' | 'splash'
let mediaIndex = 0;
let infoOpen = true;
let zoom = { s: 1, x: 0, y: 0 };
let lastFocus = null;
let visited = new Set();
let onSecret = () => {};
let lastWheelNav = 0;
let styleLabels = STYLE_LABELS;

export function setLightboxLabels(labels) {
    if (labels && typeof labels === 'object') styleLabels = labels;
}

export function setLightboxCatalogThemes(themes) {
    if (Array.isArray(themes)) catalogThemes = themes;
}

const $ = sel => root?.querySelector(sel);

function cur() {
    return list[index];
}

function curMedia() {
    return getThemeMedia(cur());
}

function activeMediaItem(m = curMedia()) {
    if (tab === 'splash' && m.splash) return m.splash;
    return m.previews[mediaIndex] || m.previews[0] || m.splash || null;
}

function label(t) {
    if (!t) return '';
    if (t.series?.variantLabel) return `${t.series.title} · ${t.series.variantLabel}`;
    return t.title || t.stThemeName || 'Тема';
}

function applyInitialMode(t, mode = 'desktop') {
    const m = getThemeMedia(t);
    if (mode === 'splash' && m.splash) {
        tab = 'splash';
        mediaIndex = 0;
        return;
    }
    if (!m.previews.length && m.splash) {
        tab = 'splash';
        mediaIndex = 0;
        return;
    }
    tab = 'previews';
    if (mode === 'mobile') {
        const mi = m.previews.findIndex(p => p.kind === 'mobile');
        mediaIndex = mi >= 0 ? mi : 0;
    } else {
        mediaIndex = 0;
    }
}

function stopVideosIn(container) {
    container?.querySelectorAll('video').forEach(v => {
        try {
            v.pause();
        } catch {
            /* noop */
        }
    });
}

function skeleton() {
    root.innerHTML = `
        <div class="lb-backdrop" data-lb="close"></div>
        <div class="lb-top">
            <div class="lb-title">
                <span class="hand lb-count" data-lb-count></span>
                <h3 data-lb-name></h3>
                <span class="hand lb-author" data-lb-author></span>
                <span class="hand lb-tpager" data-lb-tpager></span>
            </div>
            <div class="lb-tools">
                <div class="lb-frame" role="group" aria-label="Превью и заставка" data-lb-tabs></div>
                <button type="button" class="lb-tool lb-rotate" data-lb="rotate" title="Повернуть превью ПК на весь экран телефона">⟳ повернуть</button>
                <button type="button" class="lb-tool" data-lb="zoom" title="Лупа (Z)">лупа</button>
                <button type="button" class="lb-tool" data-lb="info" title="Подробности (I)">инфо</button>
                <button type="button" class="lb-tool" data-lb="share" title="Скопировать ссылку">ссылка</button>
                <button type="button" class="lb-close" data-lb="close" aria-label="Закрыть (Esc)"><span data-sketch="circle" data-seed="lbclose">✕</span></button>
            </div>
        </div>
        <div class="lb-main">
            <div class="lb-stage" data-lb-stage>
                <button type="button" class="lb-nav lb-prev" data-lb="prev" aria-label="Предыдущее превью">${arrowSvg([[0.95, 0.5], [0.55, 0.38], [0.05, 0.52]], 64, 40, 'lbprev')}</button>
                <div class="lb-viewport" data-lb-viewport></div>
                <button type="button" class="lb-nav lb-next" data-lb="next" aria-label="Следующее превью">${arrowSvg([[0.05, 0.5], [0.45, 0.62], [0.95, 0.48]], 64, 40, 'lbnext')}</button>
                <span class="hand lb-stage-counter" data-lb-stage-count></span>
                <span class="hand lb-zoomhint" data-lb-zoomhint>двойной клик — лупа</span>
            </div>
            <aside class="lb-info" data-lb-info></aside>
        </div>
        <div class="lb-strip" data-lb-strip></div>
        <p class="hand lb-keys">← → листать превью · M — ПК/телефон · Z — лупа · I — подробности · Esc — закрыть</p>`;
}

function renderStrip() {
    const strip = $('[data-lb-strip]');
    if (!strip) return;
    const m = curMedia();
    const total = m.previews.length;
    const previewBtns = m.previews
        .map((p, i) => {
            const kindLbl = PREVIEW_KIND_LABELS[p.kind] || 'Превью';
            const on = tab === 'previews' && i === mediaIndex;
            const inner =
                p.type === 'video'
                    ? p.poster
                        ? `<img src="${esc(p.poster)}" alt="" loading="lazy" decoding="async" /><span class="lb-thumb-badge hand">▶</span>`
                        : `<span class="lb-thumb-video hand">▶ ${esc(kindLbl)}</span>`
                    : `<img src="${esc(p.src)}" alt="" loading="lazy" decoding="async" /><span class="lb-thumb-badge hand">${esc(kindLbl)}</span>`;
            return `<button type="button" class="lb-thumb ${p.kind === 'mobile' ? 'is-mobile' : ''} ${on ? 'is-on' : ''}" data-lb="media-go" data-i="${i}" aria-label="${esc(`${kindLbl} (${i + 1} / ${total})`)}">${inner}</button>`;
        })
        .join('');
    const splashBtn = m.splash
        ? `<button type="button" class="lb-thumb lb-thumb-splash ${tab === 'splash' ? 'is-on' : ''}" data-lb="tab" data-tab="splash" aria-label="Заставка">
            ${
                m.splash.type === 'image'
                    ? `<img src="${esc(m.splash.src)}" alt="" loading="lazy" decoding="async" /><span class="lb-thumb-badge hand">🎬 Заставка</span>`
                    : m.splash.poster
                      ? `<img src="${esc(m.splash.poster)}" alt="" loading="lazy" decoding="async" /><span class="lb-thumb-badge hand">🎬 Заставка ▶</span>`
                      : `<span class="lb-thumb-video hand">🎬 Заставка ▶</span>`
            }
        </button>`
        : '';
    strip.innerHTML = previewBtns + splashBtn;
    strip.hidden = total <= 1 && !m.splash;
}

function markStrip() {
    const strip = $('[data-lb-strip]');
    if (!strip) return;
    strip.querySelectorAll('[data-lb="media-go"]').forEach((b, i) => b.classList.toggle('is-on', tab === 'previews' && i === mediaIndex));
    strip.querySelectorAll('[data-lb="tab"][data-tab="splash"]').forEach(b => b.classList.toggle('is-on', tab === 'splash'));
    const on = strip.querySelector('.lb-thumb.is-on');
    on?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
}

function renderInfo() {
    const t = cur();
    const box = $('[data-lb-info]');
    if (!t || !box) return;
    const palEntries = getThemePaletteEntries(t);
    const pal = palEntries
        .map(e => `<span class="dab ${e.isCustom ? 'dab-custom' : ''}" style="--c:${sanitizeHexColor(e.hex)}" title="${esc(e.isCustom ? `${e.label} · ${e.hex}` : e.hex)}"></span>`)
        .join('');
    const customColorTags = palEntries
        .filter(e => e.isCustom)
        .map(e => `<span class="tag tag-custom-color"><i style="background:${sanitizeHexColor(e.hex)}"></i>${esc(e.label)}</span>`)
        .join('');
    const styles = (t.styles || []).map(s => `<span class="tag">${esc(styleLabels[s] || s)}</span>`).join('');
    const tags = (t.tags || []).map(s => `<span class="tag tag-soft">#${esc(s)}</span>`).join('');
    const m = getThemeMedia(t);
    const feats = [
        t.features?.animated ? 'анимации при генерации' : 'без анимаций',
        t.features?.hasSplash || m.splash ? 'фирменная заставка' : '',
        t.features?.hasMobile || m.previews.some(p => p.kind === 'mobile') ? 'ПК + телефон' : '',
        m.previews.length > 2 ? `${m.previews.length} превью в ленте` : '',
        t.capabilities?.pairedWallpapers?.enabled ? 'парные обои' : '',
    ].filter(Boolean);
    const pool = catalogThemes.length ? catalogThemes : list;
    const sibs = t.series?.id
        ? pool.filter(x => x.series?.id === t.series.id).sort((a, b) => (a.series?.order || 0) - (b.series?.order || 0))
        : [];
    const variants =
        sibs.length > 1
            ? `<div class="lb-variants"><span class="hand">перекрасы:</span>${sibs
                  .map(v => `<button type="button" class="drop ${v.id === t.id ? 'is-on' : ''}" style="--c:${sanitizeHexColor(v.series?.variantColor || v.palette?.[2] || '#f2a7bd')}" data-lb="variant" data-theme-id="${esc(v.id)}" title="${esc(v.series?.variantLabel || v.title)}" aria-label="${esc(v.series?.variantLabel || v.title)}"></button>`)
                  .join('')}<span class="hand lb-variant-now">${esc(t.series?.variantLabel || '')}</span></div>`
            : '';
    box.innerHTML = `
        <div class="lb-info-paper">
            <p class="lb-desc">${esc(t.description || '')}</p>
            ${variants}
            <div class="lb-row"><span class="hand">палитра</span><span class="palette">${pal}</span></div>
            ${customColorTags ? `<div class="lb-tags lb-custom-colors">${customColorTags}</div>` : ''}
            <div class="lb-tags">${styles}${tags}</div>
            <ul class="lb-feats hand">${feats.map(x => `<li>✦ ${esc(x)}</li>`).join('')}</ul>
            <div class="lb-dl">
                ${t.files.themeJson ? `<a class="btn btn-rose" href="${esc(t.files.themeJson)}" download="${esc(t.stThemeName || t.slug)}.json">${icoDownloadSvg()}<span>Скачать .json</span> <small>${esc(formatByteSize(t.files.sizeBytes))}</small></a>` : ''}
                ${t.files.wallpaperDesktop ? `<a class="btn btn-ghost" href="${esc(t.files.wallpaperDesktop)}" download="${esc(t.slug)}-desktop.jpg">обои ПК</a>` : ''}
                ${t.files.wallpaperMobile ? `<a class="btn btn-ghost" href="${esc(t.files.wallpaperMobile)}" download="${esc(t.slug)}-mobile.jpg">обои телефон</a>` : ''}
            </div>
            ${t.author?.url ? `<div class="lb-row"><span class="hand">автор ${esc(t.author.handle || t.author.name || '')}</span>${renderSiteChannelLinkHtml(t.author.url, t.author.channelTitle)}</div>` : ''}
            <p class="hand lb-tip">в таверне ставится в 1 клик из расширения «Тематека» ✦</p>
        </div>`;
}

function renderHead() {
    const t = cur();
    const m = curMedia();
    const item = activeMediaItem(m);
    const totalPreviews = m.previews.length;
    const isMobileOrVideo = item?.kind === 'mobile' || item?.type === 'video';
    root.classList.toggle('is-mobile-frame', Boolean(isMobileOrVideo));
    if (isMobileOrVideo) root.classList.remove('is-rot');

    const countText = tab === 'splash' ? 'Заставка' : `${Math.min(mediaIndex + 1, Math.max(1, totalPreviews))} / ${Math.max(1, totalPreviews)}`;

    $('[data-lb-count]').textContent = countText;
    $('[data-lb-name]').textContent = label(t);
    $('[data-lb-author]').textContent = t?.author ? `от ${t.author.handle || t.author.name}` : '';

    const stageCount = $('[data-lb-stage-count]');
    if (stageCount) {
        const kindLbl = item ? PREVIEW_KIND_LABELS[item.kind] || '' : '';
        stageCount.textContent = tab === 'splash' ? `🎬 Заставка${item?.type === 'video' ? ' · видео' : ''}` : totalPreviews > 1 ? `${kindLbl ? `${kindLbl} · ` : ''}${mediaIndex + 1} / ${totalPreviews}` : '';
        stageCount.hidden = !stageCount.textContent;
    }

    const pager = $('[data-lb-tpager]');
    if (pager) {
        pager.innerHTML =
            list.length > 1
                ? `<button type="button" class="lb-tpager-btn" data-lb="prev-theme" title="Предыдущий перекрас / тема" aria-label="Предыдущий вариант">‹</button><span>${index + 1}/${list.length}</span><button type="button" class="lb-tpager-btn" data-lb="next-theme" title="Следующий перекрас / тема" aria-label="Следующий вариант">›</button>`
                : '';
    }

    const tabsBox = $('[data-lb-tabs]');
    if (tabsBox) {
        const hasDesktop = m.previews.some(p => p.kind !== 'mobile');
        const hasMob = m.previews.some(p => p.kind === 'mobile');
        const isMobOn = tab === 'previews' && item?.kind === 'mobile';
        const isPcOn = tab === 'previews' && !isMobOn;
        tabsBox.innerHTML = [
            hasDesktop || !hasMob
                ? `<button type="button" class="${isPcOn ? 'is-on' : ''}" data-lb="frame" data-frame="desktop">${totalPreviews > 2 ? `Превью (${totalPreviews})` : 'ПК'}</button>`
                : '',
            `<button type="button" class="${isMobOn ? 'is-on' : ''}" data-lb="frame" data-frame="mobile" ${hasMob ? '' : 'disabled'}>Телефон</button>`,
            m.splash
                ? `<button type="button" class="lb-splash-btn ${tab === 'splash' ? 'is-on' : ''}" data-lb="tab" data-tab="splash">Заставка${m.splash.type === 'video' ? ' ▶' : ''}</button>`
                : '',
        ].join('');
    }

    const zoomHint = $('[data-lb-zoomhint]');
    if (zoomHint) zoomHint.hidden = item?.type === 'video';

    const canStep = m.previews.length > 1 || (m.splash && m.previews.length > 0) || list.length > 1;
    root.querySelectorAll('.lb-nav').forEach(btn => {
        btn.hidden = !canStep;
    });
}

function slideHtml(t) {
    const m = getThemeMedia(t);
    const item = activeMediaItem(m);
    if (!item) return `<div class="lb-zoom"><div class="lb-pc"><span class="hand">превью не добавлено</span></div></div>`;
    const kindLbl = PREVIEW_KIND_LABELS[item.kind] || 'превью';
    const inner = renderPreviewMediaHtml(item, `${label(t)} — ${kindLbl}`, {
        className: item.type === 'video' ? 'lb-video' : '',
    });
    return item.kind === 'mobile' && item.type === 'image'
        ? `<div class="lb-zoom"><div class="lb-phone">${inner}</div></div>`
        : `<div class="lb-zoom"><div class="lb-pc">${inner}</div></div>`;
}

function applyZoom(el) {
    const z = el || root.querySelector('.lb-slide.is-cur .lb-zoom');
    if (!z) return;
    z.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})`;
    root.classList.toggle('is-zoomed', zoom.s > 1.01);
}

function resetZoom() {
    zoom = { s: 1, x: 0, y: 0 };
    applyZoom();
}

function showSlide(dir = 0, rebuildStrip = false) {
    const vp = $('[data-lb-viewport]');
    const t = cur();
    if (!vp || !t) return;
    zoom = { s: 1, x: 0, y: 0 };
    root.classList.remove('is-zoomed');
    const old = vp.querySelectorAll('.lb-slide');
    const slide = document.createElement('div');
    slide.className = `lb-slide is-cur ${dir > 0 ? 'from-r' : dir < 0 ? 'from-l' : 'from-0'}`;
    slide.innerHTML = slideHtml(t);
    vp.appendChild(slide);
    old.forEach(o => {
        stopVideosIn(o);
        o.classList.remove('is-cur');
        o.classList.add(dir > 0 ? 'to-l' : dir < 0 ? 'to-r' : 'to-0');
        setTimeout(() => o.remove(), 520);
    });
    requestAnimationFrame(() => slide.classList.add('in'));
    if (rebuildStrip) renderStrip();
    renderHead();
    renderInfo();
    markStrip();
    preload();
    visited.add(t.id);
    if (list.length >= 6 && visited.size === list.length) onSecret('marathon', 'Ты пролистала весь альбом до конца. Лисичка впечатлена ✦');
    try {
        const suffix = tab === 'splash' ? '&tab=splash' : activeMediaItem()?.kind === 'mobile' ? '&frame=mobile' : '';
        history.replaceState(null, '', `#theme=${encodeURIComponent(t.id)}${suffix}`);
    } catch {
        /* file:// */
    }
}

function preload() {
    const m = curMedia();
    if (m.previews.length > 1) {
        [mediaIndex - 1, mediaIndex + 1].forEach(i => {
            const p = m.previews[(i + m.previews.length) % m.previews.length];
            if (p && p.type === 'image' && p.src) {
                const im = new Image();
                im.src = p.src;
            }
        });
    }
}

function goTheme(i, dir, keepMode = 'desktop') {
    if (!list.length) return;
    const next = (i + list.length) % list.length;
    const d = dir ?? (next > index ? 1 : -1);
    index = next;
    applyInitialMode(cur(), keepMode);
    showSlide(d, true);
}

function stepMedia(delta) {
    const m = curMedia();
    const total = m.previews.length;
    if (tab === 'splash') {
        if (total > 0) {
            tab = 'previews';
            mediaIndex = delta > 0 ? 0 : total - 1;
            showSlide(delta);
        }
        return;
    }
    if (total > 1) {
        mediaIndex = (mediaIndex + delta + total) % total;
        showSlide(delta);
        return;
    }
    if (list.length > 1) {
        goTheme(index + delta, delta);
    }
}

function setFrame(fr) {
    const m = curMedia();
    if (!m.previews.length) return;
    if (fr === 'mobile') {
        const idx = m.previews.findIndex(p => p.kind === 'mobile');
        if (idx < 0) return;
        if (tab === 'previews' && mediaIndex === idx) return;
        tab = 'previews';
        mediaIndex = idx;
        showSlide(0);
    } else {
        const idx = m.previews.findIndex(p => p.kind !== 'mobile');
        const targetIdx = idx >= 0 ? idx : 0;
        if (tab === 'previews' && mediaIndex === targetIdx) return;
        tab = 'previews';
        mediaIndex = targetIdx;
        showSlide(0);
    }
}

function setTab(nextTab) {
    const m = curMedia();
    if (nextTab === 'splash') {
        if (!m.splash || tab === 'splash') return;
        tab = 'splash';
        showSlide(0);
    } else if (m.previews.length) {
        if (tab === 'previews') return;
        tab = 'previews';
        showSlide(0);
    }
}

function pickVariant(themeId) {
    if (!themeId) return;
    const wasSplash = tab === 'splash';
    let idx = list.findIndex(x => x.id === themeId);
    if (idx < 0 && catalogThemes.length) {
        const found = catalogThemes.find(x => x.id === themeId);
        if (found) {
            list = [...list];
            list.splice(index + 1, 0, found);
            idx = index + 1;
        }
    }
    if (idx < 0 || idx === index) return;
    index = idx;
    applyInitialMode(cur(), wasSplash ? 'splash' : 'desktop');
    showSlide(0, true);
}

export function openLightbox(items, i = 0, mode = 'desktop', allThemes = null) {
    if (!root || !items.length) return;
    list = items;
    if (Array.isArray(allThemes) && allThemes.length) catalogThemes = allThemes;
    index = Math.max(0, Math.min(i, items.length - 1));
    root.classList.remove('is-rot');
    applyInitialMode(cur(), mode);
    visited = new Set();
    lastFocus = document.activeElement;
    root.hidden = false;
    document.documentElement.classList.add('lb-open');
    if (window.matchMedia('(max-width: 900px)').matches) infoOpen = false;
    root.classList.toggle('info-off', !infoOpen);
    renderStrip();
    showSlide(0);
    requestAnimationFrame(() => {
        root.classList.add('is-open');
        initSketches(root);
        root.querySelectorAll('[data-sketch]').forEach(s => s.classList.add('sk-on'));
        root.querySelector('.lb-close')?.focus({ preventScroll: true });
    });
}

export function closeLightbox() {
    if (!root || root.hidden) return;
    stopVideosIn(root);
    root.classList.remove('is-open');
    document.documentElement.classList.remove('lb-open');
    setTimeout(() => {
        root.hidden = true;
        const vp = $('[data-lb-viewport]');
        if (vp) vp.innerHTML = '';
    }, 320);
    try {
        history.replaceState(null, '', location.pathname + location.search);
    } catch {
        /* file:// */
    }
    if (lastFocus instanceof HTMLElement) lastFocus.focus({ preventScroll: true });
}

async function share() {
    try {
        await navigator.clipboard.writeText(location.href);
        flash('ссылка на тему скопирована ✦');
    } catch {
        flash(location.href);
    }
}

function flash(text) {
    const n = document.createElement('div');
    n.className = 'lb-flash hand';
    n.textContent = text;
    root.appendChild(n);
    setTimeout(() => n.remove(), 2200);
}

export function initLightbox(opts = {}) {
    root = document.querySelector('[data-lightbox]');
    if (!root) return;
    onSecret = opts.onSecret || onSecret;
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Просмотр превью');
    skeleton();

    root.addEventListener('click', e => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        const b = t.closest('[data-lb]');
        if (!b) return;
        const a = b.getAttribute('data-lb');
        if (a === 'close') closeLightbox();
        else if (a === 'prev') stepMedia(-1);
        else if (a === 'next') stepMedia(1);
        else if (a === 'prev-theme') goTheme(index - 1, -1);
        else if (a === 'next-theme') goTheme(index + 1, 1);
        else if (a === 'media-go') {
            const nextIdx = Math.max(0, Number(b.getAttribute('data-i')) || 0);
            const d = tab === 'splash' ? -1 : nextIdx >= mediaIndex ? 1 : -1;
            tab = 'previews';
            mediaIndex = nextIdx;
            showSlide(d);
        } else if (a === 'variant') pickVariant(b.getAttribute('data-theme-id') || '');
        else if (a === 'tab') setTab(b.getAttribute('data-tab') === 'splash' ? 'splash' : 'previews');
        else if (a === 'frame') setFrame(b.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop');
        else if (a === 'info') {
            infoOpen = !infoOpen;
            root.classList.toggle('info-off', !infoOpen);
        } else if (a === 'zoom') {
            if (activeMediaItem()?.type === 'video') return;
            zoom = zoom.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.2, x: 0, y: 0 };
            applyZoom();
        } else if (a === 'rotate') {
            // на телефоне превью ПК можно положить «боком» — так оно занимает весь экран
            if (activeMediaItem()?.type === 'video') return;
            resetZoom();
            root.classList.toggle('is-rot');
        } else if (a === 'share') void share();
    });

    window.addEventListener('keydown', e => {
        if (root.hidden) return;
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowRight') stepMedia(1);
        else if (e.key === 'ArrowLeft') stepMedia(-1);
        else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const isMob = tab === 'previews' && activeMediaItem()?.kind === 'mobile';
            setFrame(isMob ? 'desktop' : 'mobile');
        } else if (e.key === 'z' || e.key === 'Z' || e.key === 'я' || e.key === 'Я') {
            if (activeMediaItem()?.type === 'video') return;
            zoom = zoom.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.2, x: 0, y: 0 };
            applyZoom();
        } else if (e.key === 'i' || e.key === 'I' || e.key === 'ш' || e.key === 'Ш') {
            infoOpen = !infoOpen;
            root.classList.toggle('info-off', !infoOpen);
        } else if (e.key === 'Tab') {
            const f = [...root.querySelectorAll('button:not([disabled]), a[href]')].filter(x => x.offsetParent);
            if (!f.length) return;
            const first = f[0];
            const last = f[f.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        }
    });

    const stage = root.querySelector('[data-lb-stage]');
    let down = null;
    stage.addEventListener('pointerdown', e => {
        if (e.target instanceof Element && e.target.closest('.lb-nav, video')) return;
        down = { x: e.clientX, y: e.clientY, zx: zoom.x, zy: zoom.y, t: Date.now(), id: e.pointerId };
        stage.setPointerCapture?.(e.pointerId);
    });
    stage.addEventListener('pointermove', e => {
        if (!down || zoom.s <= 1) return;
        zoom.x = down.zx + (e.clientX - down.x);
        zoom.y = down.zy + (e.clientY - down.y);
        applyZoom();
    });
    const up = e => {
        if (!down) return;
        const dx = e.clientX - down.x;
        const dy = e.clientY - down.y;
        const quick = Date.now() - down.t < 600;
        if (zoom.s <= 1 && quick) {
            if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) stepMedia(dx < 0 ? 1 : -1);
            else if (dy > 90 && Math.abs(dy) > Math.abs(dx) && e.pointerType !== 'mouse') closeLightbox();
        }
        down = null;
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', () => (down = null));
    stage.addEventListener('dblclick', e => {
        if (e.target instanceof Element && e.target.closest('.lb-nav, video')) return;
        if (activeMediaItem()?.type === 'video') return;
        if (zoom.s > 1) {
            resetZoom();
            return;
        }
        const vp = root.querySelector('[data-lb-viewport]').getBoundingClientRect();
        const cx = e.clientX - (vp.left + vp.width / 2);
        const cy = e.clientY - (vp.top + vp.height / 2);
        zoom = { s: 2.4, x: -cx * 1.4, y: -cy * 1.4 };
        applyZoom();
    });
    stage.addEventListener(
        'wheel',
        e => {
            if (e.target instanceof Element && e.target.closest('video')) return;
            e.preventDefault();
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                const now = Date.now();
                if (zoom.s <= 1 && Math.abs(e.deltaX) > 25 && now - lastWheelNav > 550) {
                    lastWheelNav = now;
                    stepMedia(e.deltaX > 0 ? 1 : -1);
                }
                return;
            }
            if (activeMediaItem()?.type === 'video') return;
            const ns = Math.max(1, Math.min(4, zoom.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
            if (ns === 1) zoom = { s: 1, x: 0, y: 0 };
            else zoom.s = ns;
            applyZoom();
        },
        { passive: false }
    );
}
