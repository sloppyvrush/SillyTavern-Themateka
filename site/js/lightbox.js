// Полноэкранный просмотр превью: листание стрелками, свайпом и колёсиком ленты,
// переключение ПК/телефон, лупа с перетаскиванием, лента миниатюр, скачивание.

import { escapeHtml as esc, sanitizeHexColor } from '../lib/security.js';
import { STYLE_LABELS, formatByteSize, renderCreatorChannelLinkHtml } from '../lib/catalog-core.js';
import { arrowSvg } from './doodles.js';
import { initSketches } from './sketch.js';

let root = null;
let list = [];
let index = 0;
let frame = 'desktop';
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

const $ = sel => root?.querySelector(sel);

function cur() {
    return list[index];
}

function srcFor(t, fr) {
    if (!t) return '';
    if (fr === 'mobile') return t.files.previewMobile || t.files.previewDesktop || '';
    return t.files.previewDesktop || t.files.previewMobile || '';
}

function label(t) {
    if (!t) return '';
    if (t.series?.variantLabel) return `${t.series.title} · ${t.series.variantLabel}`;
    return t.title || t.stThemeName || 'Тема';
}

function skeleton() {
    root.innerHTML = `
        <div class="lb-backdrop" data-lb="close"></div>
        <div class="lb-top">
            <div class="lb-title">
                <span class="hand lb-count" data-lb-count></span>
                <h3 data-lb-name></h3>
                <span class="hand lb-author" data-lb-author></span>
            </div>
            <div class="lb-tools">
                <div class="lb-frame" role="group" aria-label="Кадр">
                    <button type="button" data-lb="frame" data-frame="desktop">ПК</button>
                    <button type="button" data-lb="frame" data-frame="mobile">Телефон</button>
                </div>
                <button type="button" class="lb-tool lb-rotate" data-lb="rotate" title="Повернуть превью ПК на весь экран телефона">⟳ повернуть</button>
                <button type="button" class="lb-tool" data-lb="zoom" title="Лупа (Z)">лупа</button>
                <button type="button" class="lb-tool" data-lb="info" title="Подробности (I)">инфо</button>
                <button type="button" class="lb-tool" data-lb="share" title="Скопировать ссылку">ссылка</button>
                <button type="button" class="lb-close" data-lb="close" aria-label="Закрыть (Esc)"><span data-sketch="circle" data-seed="lbclose">✕</span></button>
            </div>
        </div>
        <div class="lb-main">
            <div class="lb-stage" data-lb-stage>
                <button type="button" class="lb-nav lb-prev" data-lb="prev" aria-label="Предыдущая">${arrowSvg([[0.95, 0.5], [0.55, 0.38], [0.05, 0.52]], 64, 40, 'lbprev')}</button>
                <div class="lb-viewport" data-lb-viewport></div>
                <button type="button" class="lb-nav lb-next" data-lb="next" aria-label="Следующая">${arrowSvg([[0.05, 0.5], [0.45, 0.62], [0.95, 0.48]], 64, 40, 'lbnext')}</button>
                <span class="hand lb-zoomhint" data-lb-zoomhint>двойной клик — лупа</span>
            </div>
            <aside class="lb-info" data-lb-info></aside>
        </div>
        <div class="lb-strip" data-lb-strip></div>
        <p class="hand lb-keys">← → листать · M — ПК/телефон · Z — лупа · I — подробности · Esc — закрыть</p>`;
}

function renderStrip() {
    const strip = $('[data-lb-strip]');
    if (!strip) return;
    strip.innerHTML = list
        .map(
            (t, i) => `<button type="button" class="lb-thumb ${i === index ? 'is-on' : ''}" data-lb="go" data-i="${i}" aria-label="${esc(label(t))}">
                <img src="${esc(srcFor(t, 'desktop'))}" alt="" loading="lazy" decoding="async" />
            </button>`
        )
        .join('');
}

function markStrip() {
    root.querySelectorAll('.lb-thumb').forEach((b, i) => b.classList.toggle('is-on', i === index));
    const on = root.querySelector('.lb-thumb.is-on');
    on?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
}

function renderInfo() {
    const t = cur();
    const box = $('[data-lb-info]');
    if (!t || !box) return;
    const pal = (t.palette || []).map(c => `<span class="dab" style="--c:${sanitizeHexColor(c)}" title="${esc(c)}"></span>`).join('');
    const styles = (t.styles || []).map(s => `<span class="tag">${esc(styleLabels[s] || s)}</span>`).join('');
    const tags = (t.tags || []).map(s => `<span class="tag tag-soft">#${esc(s)}</span>`).join('');
    const feats = [
        t.features?.animated ? 'анимации при генерации' : 'без анимаций',
        t.features?.hasSplash ? 'фирменная заставка' : '',
        t.features?.hasMobile ? 'ПК + телефон' : '',
        t.capabilities?.pairedWallpapers?.enabled ? 'парные обои' : '',
    ].filter(Boolean);
    const sibs = t.series?.id ? list.filter(x => x.series?.id === t.series.id) : [];
    const variants =
        sibs.length > 1
            ? `<div class="lb-variants"><span class="hand">перекрасы:</span>${sibs
                  .map(v => `<button type="button" class="drop ${v.id === t.id ? 'is-on' : ''}" style="--c:${sanitizeHexColor(v.series?.variantColor || '#f2a7bd')}" data-lb="go" data-i="${list.indexOf(v)}" title="${esc(v.series?.variantLabel || '')}" aria-label="${esc(v.series?.variantLabel || '')}"></button>`)
                  .join('')}</div>`
            : '';
    box.innerHTML = `
        <div class="lb-info-paper">
            <p class="lb-desc">${esc(t.description || '')}</p>
            ${variants}
            <div class="lb-row"><span class="hand">палитра</span><span class="palette">${pal}</span></div>
            <div class="lb-tags">${styles}${tags}</div>
            <ul class="lb-feats hand">${feats.map(x => `<li>✦ ${esc(x)}</li>`).join('')}</ul>
            <div class="lb-dl">
                ${t.files.themeJson ? `<a class="btn btn-rose" href="${esc(t.files.themeJson)}" download="${esc(t.stThemeName || t.slug)}.json">Скачать .json <small>${esc(formatByteSize(t.files.sizeBytes))}</small></a>` : ''}
                ${t.files.wallpaperDesktop ? `<a class="btn btn-ghost" href="${esc(t.files.wallpaperDesktop)}" download="${esc(t.slug)}-desktop.jpg">обои ПК</a>` : ''}
                ${t.files.wallpaperMobile ? `<a class="btn btn-ghost" href="${esc(t.files.wallpaperMobile)}" download="${esc(t.slug)}-mobile.jpg">обои телефон</a>` : ''}
            </div>
            ${t.author?.url ? `<div class="lb-row"><span class="hand">автор ${esc(t.author.handle || t.author.name || '')}</span>${renderCreatorChannelLinkHtml(t.author.url, t.author.channelTitle)}</div>` : ''}
            <p class="hand lb-tip">в таверне ставится в 1 клик из расширения «Тематека» ✦</p>
        </div>`;
}

function renderHead() {
    const t = cur();
    $('[data-lb-count]').textContent = `${index + 1} / ${list.length}`;
    $('[data-lb-name]').textContent = label(t);
    $('[data-lb-author]').textContent = t?.author ? `от ${t.author.handle || t.author.name}` : '';
    root.querySelectorAll('[data-lb="frame"]').forEach(b => b.classList.toggle('is-on', b.getAttribute('data-frame') === frame));
    const hasMob = Boolean(t?.files.previewMobile);
    root.querySelector('[data-frame="mobile"]')?.toggleAttribute('disabled', !hasMob);
}

function slideHtml(t) {
    const src = srcFor(t, frame);
    const inner = `<img src="${esc(src)}" alt="${esc(label(t))} — ${frame === 'mobile' ? 'телефон' : 'ПК'}" draggable="false" />`;
    return frame === 'mobile' && t.files.previewMobile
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

function showSlide(dir = 0) {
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
        o.classList.remove('is-cur');
        o.classList.add(dir > 0 ? 'to-l' : dir < 0 ? 'to-r' : 'to-0');
        setTimeout(() => o.remove(), 520);
    });
    requestAnimationFrame(() => slide.classList.add('in'));
    renderHead();
    renderInfo();
    markStrip();
    preload();
    visited.add(t.id);
    if (list.length >= 6 && visited.size === list.length) onSecret('marathon', 'Ты пролистала весь альбом до конца. Лисичка впечатлена ✦');
    try {
        history.replaceState(null, '', `#theme=${encodeURIComponent(t.id)}${frame === 'mobile' ? '&frame=mobile' : ''}`);
    } catch {
        /* file:// */
    }
}

function preload() {
    [index - 1, index + 1].forEach(i => {
        const t = list[(i + list.length) % list.length];
        const s = srcFor(t, frame);
        if (s) {
            const im = new Image();
            im.src = s;
        }
    });
}

function go(i, dir) {
    if (!list.length) return;
    const next = (i + list.length) % list.length;
    const d = dir ?? (next > index ? 1 : -1);
    index = next;
    showSlide(d);
}

function setFrame(fr) {
    if (fr === 'mobile' && !cur()?.files.previewMobile) return;
    if (fr === frame) return;
    frame = fr;
    root.classList.toggle('is-mobile-frame', fr === 'mobile');
    showSlide(0);
}

export function openLightbox(items, i = 0, fr = 'desktop') {
    if (!root || !items.length) return;
    list = items;
    index = Math.max(0, Math.min(i, items.length - 1));
    frame = fr;
    root.classList.remove('is-rot');
    root.classList.toggle('is-mobile-frame', fr === 'mobile');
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
        else if (a === 'prev') go(index - 1, -1);
        else if (a === 'next') go(index + 1, 1);
        else if (a === 'go') go(Number(b.getAttribute('data-i')) || 0);
        else if (a === 'frame') setFrame(b.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop');
        else if (a === 'info') {
            infoOpen = !infoOpen;
            root.classList.toggle('info-off', !infoOpen);
        } else if (a === 'zoom') {
            zoom = zoom.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.2, x: 0, y: 0 };
            applyZoom();
        } else if (a === 'rotate') {
            // на телефоне превью ПК можно положить «боком» — так оно занимает весь экран
            resetZoom();
            root.classList.toggle('is-rot');
        } else if (a === 'share') void share();
    });

    window.addEventListener('keydown', e => {
        if (root.hidden) return;
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowRight') go(index + 1, 1);
        else if (e.key === 'ArrowLeft') go(index - 1, -1);
        else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            setFrame(frame === 'desktop' ? 'mobile' : 'desktop');
        } else if (e.key === 'z' || e.key === 'Z' || e.key === 'я' || e.key === 'Я') {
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
        if (e.target instanceof Element && e.target.closest('.lb-nav')) return;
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
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(index + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
            else if (dy > 90 && Math.abs(dy) > Math.abs(dx) && e.pointerType !== 'mouse') closeLightbox();
        }
        down = null;
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', () => (down = null));
    stage.addEventListener('dblclick', e => {
        if (e.target instanceof Element && e.target.closest('.lb-nav')) return;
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
            e.preventDefault();
            if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                const now = Date.now();
                if (zoom.s <= 1 && Math.abs(e.deltaX) > 25 && now - lastWheelNav > 550) {
                    lastWheelNav = now;
                    go(index + (e.deltaX > 0 ? 1 : -1), e.deltaX > 0 ? 1 : -1);
                }
                return;
            }
            const ns = Math.max(1, Math.min(4, zoom.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
            if (ns === 1) zoom = { s: 1, x: 0, y: 0 };
            else zoom.s = ns;
            applyZoom();
        },
        { passive: false }
    );
}
