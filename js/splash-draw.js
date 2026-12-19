// Заставка: карандаш рисует набросок лисички (сначала лёгкие построения, потом контур и мордочку),
// затем кисточка сверху вниз закрашивает её в цвет. Всё в одном SVG поверх картинки,
// чистые векторные штрихи без фильтров — ничего не рябит.
import { FOX_SKETCH } from './fox-sketch.js';

const NS = 'http://www.w3.org/2000/svg';
const T = { guides: [0, 420], sketch: [300, 1950], paint: [1950, 3450], settle: [3450, 3900] };

const PENCIL = `
    <g class="sd-pencil-body" transform="rotate(-38)">
        <path d="M0 0 L-9 -30 L9 -30 Z" fill="#e8c9a0"/>
        <path d="M0 0 L-3.2 -10 L3.2 -10 Z" fill="#3a2b33"/>
        <rect x="-9" y="-212" width="18" height="182" rx="2" fill="#f2a7bd"/>
        <rect x="-9" y="-212" width="6" height="182" fill="#f7c6d4" opacity="0.9"/>
        <rect x="3" y="-212" width="6" height="182" fill="#d98aa3" opacity="0.8"/>
        <rect x="-9.6" y="-236" width="19.2" height="24" rx="2" fill="#cfd6df"/>
        <path d="M-9.6 -228 H9.6 M-9.6 -220 H9.6" stroke="#9aa3ad" stroke-width="1.6"/>
        <rect x="-9" y="-262" width="18" height="27" rx="7" fill="#eb8fae"/>
    </g>`;

const BRUSH = `
    <g class="sd-brush-body" transform="rotate(32)">
        <path d="M0 0 C -10 -14, -12 -34, -8 -52 L 8 -52 C 12 -34, 10 -14, 0 0 Z" fill="#f2a7bd"/>
        <path d="M-8 -52 L 8 -52 L 7 -40 L -7 -40 Z" fill="#a86a85" opacity="0.6"/>
        <rect x="-8.5" y="-80" width="17" height="30" rx="2" fill="#cfd6df"/>
        <path d="M-8.5 -70 H8.5" stroke="#9aa3ad" stroke-width="1.5"/>
        <path d="M-7 -80 C -6 -150, -4 -230, 0 -262 C 4 -230, 6 -150, 7 -80 Z" fill="#5b3f63"/>
        <path d="M-2 -90 C -1 -150, 0 -210, 0 -240" stroke="#8d6a98" stroke-width="2" fill="none"/>
    </g>`;

function el(tag, attrs = {}, parent) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    parent?.appendChild(n);
    return n;
}

const ease = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const clamp01 = t => Math.min(1, Math.max(0, t));

export function runSplashDrawing() {
    const splash = document.querySelector('[data-splash]');
    const host = splash?.querySelector('.splash-fox');
    if (!host || !document.documentElement.classList.contains('splash-on')) return;
    const paint = host.querySelector('.sf-paint');
    const svg = el('svg', { viewBox: `0 0 ${FOX_SKETCH.w} ${FOX_SKETCH.h}`, class: 'sf-draw', 'aria-hidden': 'true' });
    host.appendChild(svg);

    // лёгкие построения, как в настоящем скетче: круг головы, овал тела, ось
    const guides = el('g', { class: 'sd-guides' }, svg);
    const guideDs = [
        'M520 300 C 640 300, 690 420, 660 520 C 630 610, 470 640, 400 560 C 340 490, 360 320, 520 300',
        'M300 640 C 380 560, 640 560, 720 680 C 800 800, 760 1000, 560 1040 C 380 1070, 230 960, 250 800 C 255 740, 270 680, 300 640',
        'M520 280 C 528 500, 540 760, 530 1060',
    ];
    const guidePaths = guideDs.map(d => el('path', { d }, guides));

    const strokes = el('g', { class: 'sd-strokes' }, svg);
    const paths = FOX_SKETCH.paths.map(p => el('path', { d: p.d, 'stroke-width': (2.7 * (p.w || 1)).toFixed(2), class: p.face ? 'is-face' : '' }, strokes));

    const pencil = el('g', { class: 'sd-tool sd-pencil' }, svg);
    pencil.innerHTML = PENCIL;
    const brush = el('g', { class: 'sd-tool sd-brush' }, svg);
    brush.innerHTML = BRUSH;

    const lens = paths.map(p => p.getTotalLength());
    const total = lens.reduce((a, b) => a + b, 0);
    const starts = [];
    lens.reduce((acc, l, i) => ((starts[i] = acc), acc + l), 0);
    [...guidePaths, ...paths].forEach(p => {
        const l = p.getTotalLength();
        p.style.strokeDasharray = `${l} ${l}`;
        p.style.strokeDashoffset = String(l);
    });

    const calm = document.documentElement.classList.contains('splash-calm');
    let t0 = 0;
    let done = false;

    function frame(now) {
        if (!t0) t0 = now;
        let t = now - t0;
        if (calm || splash.classList.contains('is-skipping') || !document.body.contains(splash)) t = 99999;

        // построения
        const gk = ease(clamp01((t - T.guides[0]) / (T.guides[1] - T.guides[0])));
        guidePaths.forEach(p => (p.style.strokeDashoffset = String(p.getTotalLength() * (1 - gk))));

        // штрихи по порядку, карандаш на кончике текущей линии
        const sk = clamp01((t - T.sketch[0]) / (T.sketch[1] - T.sketch[0]));
        const drawn = sk * total;
        let tip = null;
        paths.forEach((p, i) => {
            const local = Math.min(lens[i], Math.max(0, drawn - starts[i]));
            p.style.strokeDashoffset = String(lens[i] - local);
            if (local > 0 && local < lens[i]) tip = p.getPointAtLength(local);
        });
        if (tip && sk < 1) {
            pencil.setAttribute('transform', `translate(${tip.x.toFixed(1)} ${tip.y.toFixed(1)}) scale(1.25)`);
            pencil.style.opacity = '1';
        } else if (sk >= 1) {
            pencil.style.opacity = '0';
        }

        // кисточка ведёт мазки слева направо, спускаясь сверху вниз; цвет проявляется за ней
        const pk = clamp01((t - T.paint[0]) / (T.paint[1] - T.paint[0]));
        if (paint) paint.style.setProperty('--wipe', `${(-4 + pk * 128).toFixed(2)}%`);
        if (pk > 0 && pk < 1) {
            const y = Math.min(1180, (-0.04 + 1.28 * pk) * FOX_SKETCH.h - 90);
            const sweep = Math.sin(pk * Math.PI * 7);
            const x = 450 + sweep * 300;
            brush.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(sweep * 14).toFixed(1)}) scale(1.45)`);
            brush.style.opacity = '1';
        } else {
            brush.style.opacity = '0';
        }

        // после покраски линии наброска тихо уходят, остаётся только цвет
        const st = clamp01((t - T.settle[0]) / (T.settle[1] - T.settle[0]));
        strokes.style.opacity = String(1 - st * 0.85);
        guides.style.opacity = String(0.55 * (1 - Math.max(pk, st)));

        if (t >= T.settle[1]) {
            done = true;
            return;
        }
        if (!done) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
}
