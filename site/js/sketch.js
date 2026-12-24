// Карандашный генератор «Ночной мастерской»: рисует от руки рамки, круги, стрелки,
// подчёркивания и штриховку. Всё детерминировано по seed, чтобы линии не «прыгали» при перерисовке.

export function hashSeed(str) {
    let h = 2166136261;
    const s = String(str || 'sketch');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

export function makeRng(seed) {
    let a = (typeof seed === 'number' ? seed : hashSeed(seed)) >>> 0;
    return function rng() {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const f = n => (Math.round(n * 10) / 10).toString();
const j = (r, a) => (r() * 2 - 1) * a;

/** Одна линия от руки: перелёт за концы, лёгкий изгиб. */
export function line(x1, y1, x2, y2, r, opts = {}) {
    const amp = opts.amp ?? 1.4;
    const over = opts.over ?? 5;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    const o1 = r() * over;
    const o2 = r() * over;
    const ax = x1 - ux * o1 + j(r, amp * 0.5);
    const ay = y1 - uy * o1 + j(r, amp * 0.5);
    const bx = x2 + ux * o2 + j(r, amp * 0.5);
    const by = y2 + uy * o2 + j(r, amp * 0.5);
    const bow = j(r, amp + Math.min(len * 0.012, 3));
    const c1x = ax + dx / 3 + px * bow + j(r, amp * 0.4);
    const c1y = ay + dy / 3 + py * bow + j(r, amp * 0.4);
    const c2x = ax + (dx * 2) / 3 + px * bow * 0.6 + j(r, amp * 0.4);
    const c2y = ay + (dy * 2) / 3 + py * bow * 0.6 + j(r, amp * 0.4);
    return `M${f(ax)} ${f(ay)} C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(bx)} ${f(by)}`;
}

/** Гладкая кривая через точки (Catmull-Rom → Безье). */
export function curve(points, r, amp = 0) {
    const p = points.map(([x, y]) => [x + (r ? j(r, amp) : 0), y + (r ? j(r, amp) : 0)]);
    if (p.length < 2) return '';
    let d = `M${f(p[0][0])} ${f(p[0][1])}`;
    for (let i = 0; i < p.length - 1; i++) {
        const p0 = p[i - 1] || p[i];
        const p1 = p[i];
        const p2 = p[i + 1];
        const p3 = p[i + 2] || p2;
        const c1x = p1[0] + (p2[0] - p0[0]) / 6;
        const c1y = p1[1] + (p2[1] - p0[1]) / 6;
        const c2x = p2[0] - (p3[0] - p1[0]) / 6;
        const c2y = p2[1] - (p3[1] - p1[1]) / 6;
        d += ` C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(p2[0])} ${f(p2[1])}`;
    }
    return d;
}

/** Прямоугольник от руки — два прохода карандаша. Возвращает массив путей. */
export function rect(w, h, r, opts = {}) {
    const pad = opts.pad ?? 2;
    const passes = opts.passes ?? 2;
    const out = [];
    for (let pass = 0; pass < passes; pass++) {
        const k = pass === 0 ? 1 : 0.6;
        const o = pass === 0 ? 0 : 1.6;
        const x0 = pad + j(r, o);
        const y0 = pad + j(r, o);
        const x1 = w - pad + j(r, o);
        const y1 = h - pad + j(r, o);
        const amp = (opts.amp ?? 1.3) * k;
        const over = Math.min(opts.over ?? 7, Math.min(w, h) * 0.16) * k;
        out.push(line(x0, y0, x1, y0, r, { amp, over }));
        out.push(line(x1, y0, x1, y1, r, { amp, over }));
        out.push(line(x1, y1, x0, y1, r, { amp, over }));
        out.push(line(x0, y1, x0, y0, r, { amp, over }));
    }
    return out;
}

/** Эллипс от руки с нахлёстом конца, как обводка кружком. */
export function ellipse(cx, cy, rx, ry, r, opts = {}) {
    const turns = opts.turns ?? 1.12;
    const steps = opts.steps ?? 14;
    const wob = opts.wob ?? 0.06;
    const start = r() * Math.PI * 2;
    const pts = [];
    const total = Math.round(steps * turns);
    for (let i = 0; i <= total; i++) {
        const t = start + (i / steps) * Math.PI * 2;
        const grow = 1 + (i / total) * (opts.spiral ?? 0.05);
        const k = 1 + j(r, wob);
        pts.push([cx + Math.cos(t) * rx * k * grow, cy + Math.sin(t) * ry * k * grow]);
    }
    return curve(pts, null);
}

/** Стрелка от руки через опорные точки; голова — два коротких штриха. */
export function arrow(points, r, opts = {}) {
    const body = curve(points, r, opts.amp ?? 1.2);
    const n = points.length;
    const [ex, ey] = points[n - 1];
    const [px, py] = points[n - 2];
    const ang = Math.atan2(ey - py, ex - px);
    const hl = opts.head ?? 12;
    const spread = 0.5 + j(r, 0.08);
    const h1 = line(ex, ey, ex - Math.cos(ang - spread) * hl, ey - Math.sin(ang - spread) * hl, r, { amp: 0.6, over: 1.5 });
    const h2 = line(ex, ey, ex - Math.cos(ang + spread) * hl, ey - Math.sin(ang + spread) * hl, r, { amp: 0.6, over: 1.5 });
    return [body, h1, h2];
}

/** Волнистое подчёркивание-росчерк. */
export function scribble(w, h, r, opts = {}) {
    const waves = opts.waves ?? Math.max(3, Math.round(w / 46));
    const pts = [];
    for (let i = 0; i <= waves * 2; i++) {
        const x = (i / (waves * 2)) * w;
        const y = h / 2 + (i % 2 ? -1 : 1) * (h * 0.28) + j(r, h * 0.08);
        pts.push([x, y]);
    }
    const a = curve(pts, r, 0.6);
    const back = [];
    for (let i = 0; i <= waves; i++) {
        back.push([w * 0.98 - (i / waves) * w * 0.9, h * 0.62 + j(r, h * 0.12)]);
    }
    return [a, curve(back, r, 0.8)];
}

/** Штриховка в углу/области: короткие параллельные линии. */
export function hatch(x, y, w, h, r, opts = {}) {
    const gap = opts.gap ?? 6;
    const out = [];
    for (let k = gap; k < w + h; k += gap) {
        const sx = x + Math.min(k, w);
        const sy = y + Math.max(0, k - w);
        const ex = x + Math.max(0, k - h);
        const ey = y + Math.min(k, h);
        if (Math.hypot(ex - sx, ey - sy) < 4) continue;
        out.push(line(sx, sy, ex, ey, r, { amp: 0.5, over: 1 }));
    }
    return out;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function pathsFor(kind, w, h, r) {
    switch (kind) {
        case 'circle':
            return [ellipse(w / 2, h / 2, w / 2 + 4, h / 2 + 3, r, { turns: 1.14 })];
        case 'circle-double':
            return [
                ellipse(w / 2, h / 2, w / 2 + 5, h / 2 + 4, r, { turns: 1.1 }),
                ellipse(w / 2, h / 2, w / 2 + 2, h / 2 + 6, r, { turns: 1.04, wob: 0.04 }),
            ];
        case 'underline':
            return scribble(w, Math.max(10, h), r);
        case 'line':
            return [line(4, h - 3, w - 4, h - 4, r, { amp: 1.2, over: 8 })];
        case 'box-hatch':
            return [...rect(w, h, r), ...hatch(w - 46, h - 30, 40, 24, r, { gap: 5 })];
        case 'box-light':
            return rect(w, h, r, { passes: 1, amp: 1 });
        case 'box':
        default:
            return rect(w, h, r);
    }
}

/**
 * Наносит карандашный слой на элемент с data-sketch="box|circle|underline|line|box-hatch|box-light".
 * Слой — абсолютный SVG поверх элемента, не ловит клики.
 */
export function drawSketch(el, { animate = true, preMeasured = null } = {}) {
    const kind = el.getAttribute('data-sketch') || 'box';
    let w;
    let h;
    if (preMeasured) {
        w = preMeasured.w;
        h = preMeasured.h;
    } else {
        const ow = el.offsetWidth;
        const oh = el.offsetHeight;
        if (ow > 0 && oh > 0) {
            w = Math.max(8, Math.round(ow));
            h = Math.max(8, Math.round(oh));
        } else {
            const rectBox = el.getBoundingClientRect();
            w = Math.max(8, Math.round(rectBox.width));
            h = Math.max(8, Math.round(rectBox.height));
        }
    }
    if (!w || !h) return;
    const sizeKey = `${w}x${h}:${kind}`;
    if (el.__skSize === sizeKey) return;
    el.__skSize = sizeKey;
    const seed = el.getAttribute('data-seed') || el.textContent?.slice(0, 40) || kind;
    const r = makeRng(`${seed}:${kind}`);
    let svg = el.querySelector(':scope > svg.sk-layer');
    if (!svg) {
        svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'sk-layer');
        svg.setAttribute('aria-hidden', 'true');
        el.appendChild(svg);
    }
    const isUnder = kind === 'underline' || kind === 'line';
    const vh = isUnder ? 14 : h;
    svg.setAttribute('viewBox', `-12 -12 ${w + 24} ${vh + 24}`);
    svg.setAttribute('width', String(w + 24));
    svg.setAttribute('height', String(vh + 24));
    const ds = pathsFor(kind, w, vh, r);
    const frag = document.createDocumentFragment();
    ds.forEach((d, i) => {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', d);
        p.setAttribute('class', i >= 4 && kind.startsWith('box') ? 'sk-path sk-faint' : 'sk-path');
        if (animate) {
            let len = 300;
            try {
                len = Math.ceil(p.getTotalLength()) + 2;
            } catch {
                /* старые браузеры */
            }
            p.style.setProperty('--len', String(len));
            p.style.setProperty('--d', `${(i * 0.07).toFixed(2)}s`);
        }
        frag.appendChild(p);
    });
    svg.innerHTML = '';
    svg.appendChild(frag);
    if (!animate) svg.classList.add('sk-instant');
    else svg.classList.remove('sk-instant');
}

let ro = null;
let io = null;

export function initSketches(root = document, opts = {}) {
    const instant = Boolean(opts.instant);
    const observeResize = opts.observeResize !== false;
    const els = Array.from(root.querySelectorAll('[data-sketch]'));
    if (!els.length) return;

    if (observeResize && !ro && 'ResizeObserver' in window) {
        ro = new ResizeObserver(entries => {
            for (const e of entries) {
                const el = e.target;
                if (el.isConnected && el.__skSize) drawSketch(el, { animate: false });
            }
        });
    }
    if (!instant && !io && 'IntersectionObserver' in window) {
        io = new IntersectionObserver(
            entries => {
                for (const e of entries) {
                    if (e.isIntersecting) {
                        e.target.classList.add('sk-on');
                        io.unobserve(e.target);
                    }
                }
            },
            { rootMargin: '0px 0px -8% 0px' }
        );
    }

    // Pass 1 (READ ONLY): замеряем все элементы за один проход без layout thrashing
    const measured = els.map(el => {
        const ow = el.offsetWidth;
        const oh = el.offsetHeight;
        if (ow > 0 && oh > 0) {
            return { el, w: Math.max(8, Math.round(ow)), h: Math.max(8, Math.round(oh)) };
        }
        return { el, w: 0, h: 0 };
    });

    // Pass 2 (WRITE ONLY): рисуем SVG по готовым размерам
    for (const item of measured) {
        const { el, w, h } = item;
        drawSketch(el, { animate: !instant, preMeasured: w && h ? { w, h } : null });
        if (observeResize) ro?.observe(el);
        if (instant) {
            el.classList.add('sk-on');
            continue;
        }
        if (el.hasAttribute('data-sketch-hover')) continue;
        if (io) io.observe(el);
        else el.classList.add('sk-on');
    }
}
