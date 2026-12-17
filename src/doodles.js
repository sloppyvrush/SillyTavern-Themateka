// Библиотека рисовашек: луна, звёзды, банка с жуком, конверт, веер выкрасок, кисть,
// лапка, лоза, стрелки. Каждый рисунок строится карандашным генератором, поэтому все
// линии в одной манере: перелёт за концы, два прохода, заливка «мимо контура».

import { makeRng, line, curve, ellipse, arrow, hatch } from './sketch.js';

const P = (d, cls = '') => `<path d="${d}" class="${cls}"/>`;

function blob(cx, cy, rx, ry, r, wob = 0.1, steps = 10) {
    const pts = [];
    const start = r() * Math.PI * 2;
    for (let i = 0; i < steps; i++) {
        const t = start + (i / steps) * Math.PI * 2;
        const k = 1 + (r() * 2 - 1) * wob;
        pts.push([cx + Math.cos(t) * rx * k, cy + Math.sin(t) * ry * k]);
    }
    pts.push(pts[0], pts[1], pts[2]);
    return `${curve(pts, null)} Z`;
}

function poly(points, r, amp = 1.2) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        out.push(line(a[0], a[1], b[0], b[1], r, { amp, over: 3 }));
    }
    return out;
}

function fillPoly(points, r, dx = 2.5, dy = 2.5, jit = 1.5) {
    const p = points.map(([x, y]) => [x + dx + (r() * 2 - 1) * jit, y + dy + (r() * 2 - 1) * jit]);
    return `M${p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L')} Z`;
}

function starPoints(cx, cy, R, rIn, rot = 0) {
    const pts = [];
    for (let i = 0; i < 8; i++) {
        const a = rot + (i * Math.PI) / 4 - Math.PI / 2;
        const rad = i % 2 === 0 ? R : rIn;
        pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
    }
    return pts;
}

function wrap(vb, inner, cls = '') {
    return `<svg class="dd ${cls}" viewBox="${vb}" aria-hidden="true" focusable="false">${inner}</svg>`;
}

const DRAW = {
    star(r, o) {
        const fillCls = o.fill || 'fill-ice';
        const pts = starPoints(60, 60, 46, 12, (r() - 0.5) * 0.2);
        return wrap('0 0 120 120', `${P(fillPoly(pts, r, 3, 3), fillCls)}${poly(pts, r, 0.9).map(d => P(d, 'st')).join('')}${P(line(84, 22, 96, 34, r, { amp: 0.4, over: 1 }), 'st thin')}`);
    },
    sparkle(r, o) {
        const fillCls = o.fill || 'fill-pearl';
        const pts = starPoints(30, 30, 26, 5, 0);
        return wrap('0 0 60 60', `${P(fillPoly(pts, r, 0, 0, 0.6), fillCls)}`, 'dd-sparkle');
    },
    moon(r) {
        const R = 44;
        const cx = 58;
        const cy = 60;
        const outer = [];
        for (let a = 58; a <= 302; a += 22) {
            const t = (a * Math.PI) / 180;
            outer.push([cx + Math.cos(t) * R, cy + Math.sin(t) * R]);
        }
        const p1 = outer[0];
        const p2 = outer[outer.length - 1];
        const icx = cx + 26;
        const icy = cy - 4;
        const ir = Math.hypot(p1[0] - icx, p1[1] - icy);
        const a1 = Math.atan2(p2[1] - icy, p2[0] - icx);
        let a2 = Math.atan2(p1[1] - icy, p1[0] - icx);
        // внутренняя дуга идёт через левую сторону (через π), иначе вместо серпа получается круг
        if (a2 > a1) a2 -= Math.PI * 2;
        const inner = [];
        for (let k = 0; k <= 8; k++) {
            const t = a1 + ((a2 - a1) * k) / 8;
            inner.push([icx + Math.cos(t) * ir, icy + Math.sin(t) * ir]);
        }
        const shape = [...outer, ...inner.slice(1)];
        const fill = `${curve([...shape, shape[0], shape[1]].map(([x, y]) => [x + 3, y + 3]), null)} Z`;
        return wrap(
            '0 0 120 120',
            `${P(fill, 'fill-pearl')}${P(curve(outer, r, 0.8), 'st')}${P(curve(inner, r, 0.8), 'st')}${hatch(26, 52, 18, 26, r, { gap: 4 })
                .map(d => P(d, 'st thin faint'))
                .join('')}${P(curve([[22, 30], [12, 22], [10, 12]], r, 0.5), 'st thin faint')}`
        );
    },
    jar(r) {
        const body = [
            [34, 40], [86, 40], [95, 50], [98, 62], [98, 100], [92, 112], [80, 116], [40, 116], [28, 112], [22, 100], [22, 62], [25, 50],
        ];
        const closed = [...body, body[0], body[1]];
        const glow = '<circle cx="60" cy="80" r="46" fill="url(#ddGlow)" class="dd-glow"/>';
        const beetle = `<g class="dd-beetle"><g transform="translate(60 80) scale(1.55) translate(-60 -80)">
            ${P(blob(60, 80, 5.5, 7.5, r, 0.06, 8), 'fill-ice')}
            ${P(blob(51, 73, 9, 5, r, 0.12, 8), 'fill-wing')}
            ${P(blob(69, 73, 9, 5, r, 0.12, 8), 'fill-wing')}
            ${P(line(58, 72, 54, 65, r, { amp: 0.3, over: 0.5 }), 'st thin')}
            ${P(line(62, 72, 66, 65, r, { amp: 0.3, over: 0.5 }), 'st thin')}
        </g></g>`;
        const fill = `${curve(closed.map(([x, y]) => [x + 3, y + 3]), null)} Z`;
        const glass = P(curve(closed, r, 0.9), 'st') + P(curve(closed.slice(2, 9), r, 1.4), 'st thin faint');
        const lidPts = [[32, 27], [88, 27], [90, 40], [30, 40]];
        const lid = [P(fillPoly(lidPts, r, 2, 2, 0.6), 'fill-plum'), ...poly(lidPts, r, 0.6).map(d => P(d, 'st'))].join('');
        const shine = `${P(curve([[32, 60], [30, 82], [34, 102]], r, 0.6), 'st thin pearl-ink')}${P(line(39, 62, 39, 72, r, { amp: 0.4, over: 1 }), 'st thin pearl-ink')}`;
        const ribbon = `${P(curve([[26, 46], [60, 53], [94, 46]], r, 0.8), 'st rose-ink')}${P(curve([[90, 49], [101, 62], [96, 76]], r, 0.8), 'st thin rose-ink')}${P(curve([[93, 49], [106, 56], [108, 68]], r, 0.8), 'st thin rose-ink')}`;
        return wrap('0 0 120 124', `${glow}${P(fill, 'fill-glass')}${beetle}${glass}${lid}${shine}${ribbon}`, 'dd-jar');
    },
    envelope(r) {
        const box = [[14, 34], [106, 34], [106, 96], [14, 96]];
        const flap = [line(14, 36, 60, 70, r, { amp: 0.8 }), line(60, 70, 106, 36, r, { amp: 0.8 }), line(14, 94, 48, 62, r, { amp: 0.6, over: 2 }), line(106, 94, 72, 62, r, { amp: 0.6, over: 2 })];
        const seal = `${P(blob(60, 70, 11, 10, r, 0.14, 9), 'fill-rose')}${P(ellipse(60, 70, 7, 6.5, r, { turns: 1.05, steps: 9 }), 'st thin plum-ink')}`;
        return wrap('0 0 120 120', `${P(fillPoly(box, r, 3, 3), 'fill-plum')}${poly(box, r).map(d => P(d, 'st')).join('')}${flap.map(d => P(d, 'st')).join('')}${seal}`);
    },
    swatch(r) {
        const fills = ['fill-plum', 'fill-ice', 'fill-pearl', 'fill-dusty', 'fill-rose'];
        let inner = '';
        fills.forEach((cls, i) => {
            const ang = -62 + i * 22 + (r() - 0.5) * 4;
            const t = (ang * Math.PI) / 180;
            const card = [[-7, -6], [7, -6], [8, -70], [-8, -70]];
            const rot = card.map(([x, y]) => [60 + x * Math.cos(t) - y * Math.sin(t), 104 + x * Math.sin(t) + y * Math.cos(t)]);
            inner += P(fillPoly(rot, r, 1.5, 1.5, 0.8), cls) + poly(rot, r, 0.6).map(d => P(d, 'st thin')).join('');
        });
        inner += P(ellipse(60, 104, 4, 4, r, { steps: 8 }), 'st');
        return wrap('0 0 120 120', inner);
    },
    brush(r) {
        const handle = [[20, 104], [26, 98], [74, 46], [68, 40]];
        const fer = [[68, 40], [74, 46], [84, 36], [78, 30]];
        const tip = `M78 30 C 86 18, 96 14, 100 12 C 98 18, 92 28, 84 36 Z`;
        return wrap(
            '0 0 120 120',
            `${P(fillPoly(handle, r, 2, 2), 'fill-plum')}${poly(handle, r, 0.7).map(d => P(d, 'st')).join('')}${poly(fer, r, 0.5).map(d => P(d, 'st')).join('')}${P(tip, 'fill-rose')}${P(curve([[78, 30], [90, 20], [100, 12]], r, 0.5), 'st thin')}${P(blob(104, 22, 3.5, 5, r, 0.1, 7), 'fill-rose')}`
        );
    },
    heart(r) {
        const d = curve([[60, 96], [30, 70], [24, 44], [40, 30], [60, 44], [80, 30], [96, 44], [90, 70], [60, 96]], r, 1.2);
        return wrap('0 0 120 120', `${P(`${curve([[63, 99], [33, 73], [27, 47], [43, 33], [63, 47], [83, 33], [99, 47], [93, 73], [63, 99]], null)} Z`, 'fill-rose')}${P(d, 'st')}`);
    },
    paw(r) {
        const toes = [[36, 40], [52, 28], [70, 28], [86, 40]]
            .map(([x, y]) => P(blob(x, y, 8, 10, r, 0.12, 8), 'fill-rose') + P(ellipse(x - 2, y - 2, 8, 10, r, { steps: 8 }), 'st thin'))
            .join('');
        return wrap('0 0 120 120', `${toes}${P(blob(61, 74, 22, 18, r, 0.1, 10), 'fill-rose')}${P(ellipse(59, 72, 22, 18, r, { steps: 10 }), 'st thin')}`);
    },
    vine(r) {
        const stem = [[6, 60], [30, 44], [56, 58], [82, 40], [114, 52]];
        let leaves = '';
        stem.slice(1, 4).forEach(([x, y], i) => {
            const up = i % 2 === 0 ? -1 : 1;
            leaves += P(blob(x + 4, y + up * 10, 7, 4, r, 0.1, 7), 'fill-pearl soft');
            leaves += P(curve([[x, y], [x + 4, y + up * 7], [x + 10, y + up * 10]], r, 0.4), 'st thin');
        });
        return wrap('0 0 120 100', `${P(curve(stem, r, 1), 'st')}${leaves}`);
    },
    beetle(r) {
        return wrap(
            '0 0 60 60',
            `<circle cx="30" cy="30" r="28" fill="url(#ddGlow)"/>${P(blob(17, 24, 12, 6, r, 0.12, 8), 'fill-wing dd-wing-l')}${P(blob(43, 24, 12, 6, r, 0.12, 8), 'fill-wing dd-wing-r')}${P(blob(30, 32, 6, 9, r, 0.06, 8), 'fill-ice')}${P(line(28, 23, 24, 15, r, { amp: 0.3, over: 0.5 }), 'st thin')}${P(line(32, 23, 36, 15, r, { amp: 0.3, over: 0.5 }), 'st thin')}`,
            'dd-beetle-solo'
        );
    },
    spiral(r) {
        const pts = [];
        for (let i = 0; i < 26; i++) {
            const t = i * 0.55;
            const rad = 4 + i * 1.6;
            pts.push([60 + Math.cos(t) * rad, 60 + Math.sin(t) * rad]);
        }
        return wrap('0 0 120 120', P(curve(pts, r, 0.6), 'st'));
    },
    pearls(r) {
        let inner = P(curve([[8, 14], [36, 44], [60, 52], [84, 44], [112, 14]], r, 0.8), 'st thin faint');
        for (let i = 0; i <= 10; i++) {
            const t = i / 10;
            const x = 8 + t * 104;
            const y = 14 + Math.sin(t * Math.PI) * 38;
            inner += P(blob(x, y, 4.6, 4.6, r, 0.08, 7), 'fill-pearl') + P(ellipse(x - 1, y - 1, 4.6, 4.6, r, { steps: 7 }), 'st thin');
        }
        return wrap('0 0 120 64', inner);
    },
};

/** Возвращает SVG-строку рисунка. */
export function doodle(name, seed = name, opts = {}) {
    const fn = DRAW[name];
    if (!fn) return '';
    return fn(makeRng(`${name}:${seed}`), opts);
}

/** Стрелка-рисовашка заданного размера через точки в долях 0..1. */
export function arrowSvg(points01, w, h, seed = 'arrow', cls = '') {
    const r = makeRng(`arrow:${seed}`);
    const pts = points01.map(([x, y]) => [x * w, y * h]);
    const ds = arrow(pts, r, { head: Math.max(9, Math.min(w, h) * 0.18) });
    return `<svg class="dd dd-arrow ${cls}" viewBox="-6 -6 ${w + 12} ${h + 12}" width="${w}" height="${h}" aria-hidden="true">${ds
        .map(d => `<path d="${d}" class="st sk-path"/>`)
        .join('')}</svg>`;
}

/** Расставляет рисовашки по элементам с data-doodle="имя" (+ data-seed). */
export function mountDoodles(root = document) {
    root.querySelectorAll('[data-doodle]').forEach(el => {
        if (el.__dd) return;
        el.__dd = true;
        const name = el.getAttribute('data-doodle');
        const seed = el.getAttribute('data-seed') || name;
        const fill = el.getAttribute('data-fill') || undefined;
        el.innerHTML = doodle(name, seed, { fill });
    });
    root.querySelectorAll('[data-arrow]').forEach(el => {
        if (el.__dd) return;
        el.__dd = true;
        try {
            const pts = JSON.parse(el.getAttribute('data-arrow'));
            const w = Number(el.getAttribute('data-w')) || 120;
            const h = Number(el.getAttribute('data-h')) || 80;
            el.innerHTML = arrowSvg(pts, w, h, el.getAttribute('data-seed') || 'a');
        } catch {
            /* кривые координаты — пропускаем */
        }
    });
}
