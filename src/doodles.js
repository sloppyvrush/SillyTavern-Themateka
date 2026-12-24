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

const SAFE_FILL_CLS_RE = /^fill-[a-z0-9-]+$/;

function sanitizeFillClass(raw, fallback) {
    return typeof raw === 'string' && SAFE_FILL_CLS_RE.test(raw) ? raw : fallback;
}

const DRAW = {
    star(r, o) {
        const fillCls = sanitizeFillClass(o.fill, 'fill-ice');
        const pts = starPoints(60, 60, 46, 12, (r() - 0.5) * 0.2);
        return wrap('0 0 120 120', `${P(fillPoly(pts, r, 3, 3), fillCls)}${poly(pts, r, 0.9).map(d => P(d, 'st')).join('')}${P(line(84, 22, 96, 34, r, { amp: 0.4, over: 1 }), 'st thin')}`);
    },
    sparkle(r, o) {
        const fillCls = sanitizeFillClass(o.fill, 'fill-pearl');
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
        // Аккуратный конверт: ровный прямоугольник, клапан до центра, боковые сгибы
        // упираются в край клапана, а не торчат мимо. Карандаш мягкий — amp низкий.
        const L = 14, R = 106, T = 32, B = 94, cx = 60, cy = 68;
        const soft = { amp: 0.45, over: 1.2 };
        const box = [[L, T], [R, T], [R, B], [L, B]];
        const edges = box.map((a, i) => {
            const b = box[(i + 1) % 4];
            return line(a[0], a[1], b[0], b[1], r, soft);
        });
        // точка, где линия от нижнего угла к центру встречает край клапана
        const meet = (ax, ay, fx, fy) => {
            // клапан: от (fx,fy) к (cx,cy); сгиб: от (ax,ay) к (cx, cy - 8)
            const tx = cx, ty = cy - 8;
            const d1x = cx - fx, d1y = cy - fy, d2x = tx - ax, d2y = ty - ay;
            const den = d1x * d2y - d1y * d2x || 1;
            const t = ((ax - fx) * d2y - (ay - fy) * d2x) / den;
            return [fx + d1x * t, fy + d1y * t];
        };
        const mL = meet(L, B, L, T);
        const mR = meet(R, B, R, T);
        const flapFill = `M${L + 1} ${T + 1} L${cx} ${cy} L${R - 1} ${T + 1} Z`;
        const folds = [
            line(L + 1, T + 1, cx, cy, r, soft),
            line(cx, cy, R - 1, T + 1, r, soft),
            line(L + 1, B - 1, mL[0], mL[1], r, { amp: 0.35, over: 0.4 }),
            line(R - 1, B - 1, mR[0], mR[1], r, { amp: 0.35, over: 0.4 }),
        ];
        const seal = `${P(blob(cx, cy - 1, 10.5, 9.5, r, 0.1, 10), 'fill-rose')}${P(ellipse(cx, cy - 1, 6.2, 5.8, r, { turns: 1.03, steps: 10 }), 'st thin plum-ink')}`;
        return wrap(
            '0 0 120 120',
            `${P(fillPoly(box, r, 2.5, 2.5, 0.6), 'fill-plum')}${P(flapFill, 'fill-plum-hi')}${edges.map(d => P(d, 'st')).join('')}${folds.map(d => P(d, 'st')).join('')}${seal}`
        );
    },
    key(r) {
        // Старинный ключик: ушко-кольцо сверху (за него он и висит), стержень, бородка.
        const bow = `${P(ellipse(60, 30, 17, 17, r, { turns: 1.04, steps: 12 }), 'st')}${P(ellipse(60, 30, 8, 8, r, { turns: 1.02, steps: 10 }), 'st thin')}`;
        const bowFill = P(blob(61.5, 31.5, 16, 16, r, 0.04, 12), 'fill-rose');
        const hole = P(blob(60, 30, 7.4, 7.4, r, 0.04, 10), 'fill-hole');
        const collar = `${P(line(52, 52, 68, 52, r, { amp: 0.3, over: 0.6 }), 'st')}${P(line(53, 57, 67, 57, r, { amp: 0.3, over: 0.6 }), 'st')}`;
        const shaftFill = `M56.5 47 L64.5 47 L64.5 106 L56.5 106 Z`;
        const shaft = `${P(line(56, 47, 56, 106, r, { amp: 0.4, over: 0.8 }), 'st')}${P(line(64, 47, 64, 100, r, { amp: 0.4, over: 0.8 }), 'st')}`;
        const bit = [[64, 82], [82, 82], [82, 90], [75, 90], [75, 95], [82, 95], [82, 106], [56, 106]];
        const bitFill = P(fillPoly([[64, 82], [82, 82], [82, 106], [64, 106]], r, 1.5, 1.5, 0.5), 'fill-pearl');
        const bitLines = bit.slice(0, -1).map((a, i) => P(line(a[0], a[1], bit[i + 1][0], bit[i + 1][1], r, { amp: 0.3, over: 0.6 }), 'st')).join('');
        const glint = P(curve([[48, 22], [46, 28], [47, 34]], r, 0.3), 'st thin pearl-ink');
        return wrap('0 0 120 120', `${bowFill}${hole}${P(shaftFill, 'fill-rose')}${bitFill}${bow}${collar}${shaft}${bitLines}${glint}`);
    },
    books(r) {
        // Стопка скетчбуков, на которую опирается лисичка в подвале. viewBox совпадает
        // по ширине с mascot-peek (560): линия среза лисички ложится на y = 22.
        const soft = { amp: 0.7, over: 2 };
        const quad = (pts, fill) => `${P(fillPoly(pts, r, 2, 2, 0.6), fill)}${pts.map((a, i) => P(line(a[0], a[1], pts[(i + 1) % pts.length][0], pts[(i + 1) % pts.length][1], r, soft), 'st')).join('')}`;
        let out = '';
        // нижняя книга
        out += quad([[40, 120], [536, 116], [540, 168], [36, 172]], 'fill-dusty');
        for (let k = 0; k < 4; k++) out += P(line(330, 128 + k * 9, 528, 126 + k * 9, r, { amp: 0.4, over: 1 }), 'st thin faint');
        out += P(line(36, 122, 534, 116, r, soft), 'st');
        // средняя книга, чуть сдвинута
        out += quad([[18, 64], [512, 60], [516, 118], [22, 122]], 'fill-ice');
        for (let k = 0; k < 5; k++) out += P(line(300, 72 + k * 9, 506, 69 + k * 9, r, { amp: 0.4, over: 1 }), 'st thin faint');
        out += P(curve([[66, 64], [64, 92], [68, 121]], r, 0.6), 'st thin');
        // верхняя книга: верхняя крышка (вид сверху) + передний срез
        out += quad([[78, 2], [492, 0], [524, 22], [44, 24]], 'fill-plum');
        out += quad([[44, 24], [524, 22], [522, 62], [46, 64]], 'fill-plum-hi');
        for (let k = 0; k < 3; k++) out += P(line(420, 32 + k * 9, 514, 31 + k * 9, r, { amp: 0.3, over: 1 }), 'st thin faint');
        // ленточка-закладка и наклейка-звёздочка
        out += P(`M470 60 L486 60 L486 104 L478 96 L470 104 Z`, 'fill-rose') + P(curve([[470, 60], [471, 82], [470, 104]], r, 0.4), 'st thin') + P(curve([[486, 60], [487, 82], [486, 104]], r, 0.4), 'st thin');
        const sp = starPoints(96, 42, 11, 3.5, 0.1);
        out += P(fillPoly(sp, r, 0, 0, 0.3), 'fill-pearl');
        return wrap('0 -4 560 182', out, 'dd-books');
    },
    letter(r) {
        // Натюрморт для «Прислать тему»: открытый конверт, из него торчит лист с мини-темой,
        // марка с луной, сургуч. Линии мягкие и ровные.
        const soft = { amp: 0.5, over: 1.5 };
        const edge = pts => pts.map((a, i) => P(line(a[0], a[1], pts[(i + 1) % pts.length][0], pts[(i + 1) % pts.length][1], r, soft), 'st')).join('');
        const L = 30, R = 230, T = 96, B = 206;
        let out = '';
        // задняя стенка и открытый клапан
        const back = [[L, T], [R, T], [R, B], [L, B]];
        out += P(fillPoly(back, r, 3, 3, 0.6), 'fill-plum');
        const flap = [[L, T], [130, 34], [R, T]];
        out += P(fillPoly(flap, r, 2, 2, 0.6), 'fill-plum-hi') + P(line(L, T, 130, 34, r, soft), 'st') + P(line(130, 34, R, T, r, soft), 'st');
        // лист с мини-превью темы
        const sheet = [[58, 54], [196, 50], [200, 170], [62, 174]];
        out += P(fillPoly(sheet, r, 2, 2, 0.5), 'fill-pearl') + edge(sheet);
        out += P(fillPoly([[72, 66], [184, 63], [186, 112], [74, 115]], r, 0, 0, 0.3), 'fill-ice soft') + edge([[72, 66], [184, 63], [186, 112], [74, 115]]).replace(/class="st"/g, 'class="st thin"');
        out += P(blob(92, 86, 9, 9, r, 0.08, 9), 'fill-rose');
        for (let k = 0; k < 3; k++) out += P(line(108, 78 + k * 9, 176 - k * 14, 77 + k * 9, r, { amp: 0.3, over: 0.6 }), 'st thin');
        for (let k = 0; k < 3; k++) out += P(line(76, 126 + k * 10, 186 - k * 22, 124 + k * 10, r, { amp: 0.3, over: 0.6 }), 'st thin faint');
        // передний карман конверта
        const pocket = `M${L} ${T + 4} L130 150 L${R} ${T + 4} L${R} ${B} L${L} ${B} Z`;
        out += P(pocket, 'fill-plum-solid') + P(line(L + 1, T + 3, 130, 150, r, soft), 'st') + P(line(130, 150, R - 1, T + 3, r, soft), 'st') + edge(back).replace(/class="st"/g, 'class="st"');
        out += P(line(L + 2, B - 2, 98, 132, r, { amp: 0.35, over: 0.4 }), 'st thin') + P(line(R - 2, B - 2, 162, 132, r, { amp: 0.35, over: 0.4 }), 'st thin');
        // сургуч
        out += P(blob(130, 150, 15, 14, r, 0.1, 11), 'fill-rose') + P(ellipse(130, 150, 9, 8.5, r, { turns: 1.03, steps: 10 }), 'st thin plum-ink');
        // марка с луной
        const stamp = [[184, 170], [216, 168], [218, 198], [186, 200]];
        out += P(fillPoly(stamp, r, 1.5, 1.5, 0.4), 'fill-ice') + edge(stamp).replace(/class="st"/g, 'class="st thin"');
        out += P(blob(200, 184, 7, 7, r, 0.05, 9), 'fill-pearl') + P(blob(203.5, 182, 5.6, 5.6, r, 0.05, 9), 'fill-ice');
        // искорки
        out += P(fillPoly(starPoints(36, 46, 10, 2.6, 0), r, 0, 0, 0.3), 'fill-pearl') + P(fillPoly(starPoints(236, 64, 7, 2, 0.2), r, 0, 0, 0.3), 'fill-rose');
        return wrap('0 20 260 196', out, 'dd-letter');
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
        const rawFill = el.getAttribute('data-fill') || '';
        const fill = SAFE_FILL_CLS_RE.test(rawFill) ? rawFill : undefined;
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
