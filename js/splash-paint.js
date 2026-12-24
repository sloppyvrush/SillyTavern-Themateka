// Заставка сайта Тематеки («Ночная мастерская») — 4 фазы (~4,5 с):
// 1) 0.00–1.35 с: 6 цветных капель краски падают сверху на тёмно-сливовый клетчатый лист со звёздами
//    и расплющиваются в горизонтальный ряд из 6 акварельных клякс.
// 2) 1.40–2.20 с: все 6 клякс срываются с листа, по плавной дуге устремляются к центру
//    и сливаются в одну светящуюся жемчужную точку.
// 3) 2.15–3.85 с: точка мягкой вспышкой раскрывается в полумесяц со спящей лисичкой
//    (./art/mascot-sleep.webp), розовым ореолом, z/Z и звёздочками ✧, а под ним пишутся
//    градиентная «Тематека», тонкая линия и «АРХИВ ТЕМ ДЛЯ SILLYTAVERN».
// 4) 3.85–4.50 с: плавное акварельное растворение на открывшийся сайт.
// Клик/тап/клавиша пропускают заставку сразу (управляет app.js); при prefers-reduced-motion (splash-calm)
// без мелькания показывается готовая эмблема и мягко гаснет.

const DROP_COLORS = ['#f2a7bd', '#a9cde8', '#b59be0', '#e473a8', '#f0c36d', '#f5ede3'];
const BG = '#160f19';

const T = {
    dropFirst: 45,
    dropStep: 150,
    dropFall: 440,
    dropPop: 120,
    mergeStart: 1400,
    mergeStagger: 46,
    mergeEnd: 2190,
    bloomAt: 2160,
    dissolveStart: 3850,
    dissolveEnd: 4480,
};

function makeRng(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const easeInOutCubic = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOutCubic = k => 1 - Math.pow(1 - k, 3);

function cubicPt(p0, p1, p2, p3, u) {
    const m = 1 - u;
    const m2 = m * m;
    const u2 = u * u;
    return {
        x: m2 * m * p0.x + 3 * m2 * u * p1.x + 3 * m * u2 * p2.x + u2 * u * p3.x,
        y: m2 * m * p0.y + 3 * m2 * u * p1.y + 3 * m * u2 * p2.y + u2 * u * p3.y,
    };
}

export function runSplashPaint() {
    const splash = document.querySelector('[data-splash]');
    const root = document.documentElement;
    if (!splash || !root.classList.contains('splash-on')) return;
    const canvas = splash.querySelector('.splash-canvas');
    const emblem = splash.querySelector('[data-splash-emblem]');
    const cradle = splash.querySelector('.splash-cradle');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const calm = root.classList.contains('splash-calm');

    let W = 0;
    let H = 0;
    let dpr = 1;
    let stars = [];
    let drops = [];
    let irisLobes = [];
    let cradleCenter = null;

    function rebuildScene() {
        const r = makeRng(202612);
        const starCount = clamp(Math.round((W * H) / 19000), 34, 72);
        const starPalette = ['#f5ede3', '#f2a7bd', '#b8d4ea', '#d8c5eb'];
        stars = Array.from({ length: starCount }, () => ({
            x: r() * W,
            y: r() * H,
            rad: 0.65 + r() * 1.15,
            alpha: 0.18 + r() * 0.42,
            speed: 0.0014 + r() * 0.0022,
            phase: r() * Math.PI * 2,
            color: starPalette[Math.floor(r() * starPalette.length)],
        }));

        const mobile = W < 560;
        const spread = mobile
            ? clamp(W * 0.74, 210, W - 64)
            : clamp(W * 0.44, 340, 560);
        const rowY = H * (mobile ? 0.63 : 0.65);
        const baseRad = clamp(Math.min(W, H) * (mobile ? 0.032 : 0.022), 11.5, 19.5);

        drops = DROP_COLORS.map((color, i) => {
            const frac = i / (DROP_COLORS.length - 1);
            const x = W * 0.5 - spread * 0.5 + spread * frac;
            const y = rowY + (i % 2 === 0 ? -1.5 : 1.5);
            const lr = makeRng(910 + i * 73);
            const lobes = Array.from({ length: 12 }, () => 0.8 + lr() * 0.36);
            return {
                i,
                color,
                x,
                y,
                rad: baseRad,
                lobes,
                t0: T.dropFirst + i * T.dropStep,
                tLand: T.dropFirst + i * T.dropStep + T.dropFall,
                m0: T.mergeStart + i * T.mergeStagger,
            };
        });

        const ir = makeRng(4411);
        irisLobes = Array.from({ length: 28 }, () => ({
            amp: 0.88 + ir() * 0.22,
            freq: 1 + Math.floor(ir() * 3),
            phase: ir() * Math.PI * 2,
        }));
    }

    function resize() {
        dpr = Math.min(2, window.devicePixelRatio || 1);
        W = window.innerWidth || 1280;
        H = window.innerHeight || 720;
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        canvas.style.width = `${W}px`;
        canvas.style.height = `${H}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (cradle) {
            const rect = cradle.getBoundingClientRect();
            cradleCenter = rect.width > 0 ? { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.54 } : null;
        }
        rebuildScene();
    }

    resize();
    const onResize = () => {
        if (!splash.isConnected) return;
        resize();
        if (calm) drawPaper(0);
    };
    window.addEventListener('resize', onResize, { passive: true });

    // Центр полумесяца совпадает с реальным положением .splash-cradle на любом экране
    function targetCenter() {
        if (cradleCenter) return cradleCenter;
        const mobile = W < 560;
        return { x: W * 0.5, y: H * (mobile ? 0.39 : 0.38) };
    }

    function drawPaper(t) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.fillStyle = BG;
        ctx.fillRect(0, 0, W, H);

        const c = targetCenter();
        const g = ctx.createRadialGradient(c.x, H * 0.44, 0, c.x, H * 0.44, Math.max(W, H) * 0.72);
        g.addColorStop(0, 'rgba(90, 62, 102, 0.38)');
        g.addColorStop(0.55, 'rgba(36, 22, 44, 0.16)');
        g.addColorStop(1, 'rgba(6, 3, 9, 0.72)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);

        // Клетка скетчбука
        const step = 28;
        const ox = Math.round((W % step) * 0.5) + 0.5;
        const oy = Math.round((H % step) * 0.5) + 0.5;
        ctx.strokeStyle = 'rgba(244, 237, 230, 0.038)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = ox; x < W; x += step) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, H);
        }
        for (let y = oy; y < H; y += step) {
            ctx.moveTo(0, y);
            ctx.lineTo(W, y);
        }
        ctx.stroke();

        // Мелкие мерцающие звёздные точки
        for (const st of stars) {
            const tw = 0.58 + 0.42 * Math.sin(t * st.speed + st.phase);
            ctx.globalAlpha = st.alpha * tw;
            ctx.fillStyle = st.color;
            ctx.beginPath();
            ctx.arc(st.x, st.y, st.rad, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    }

    function drawTeardrop(x, y, rad, color, stretch = 1) {
        const s = rad * 0.56;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1 / Math.sqrt(stretch), stretch);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, -s * 2.35);
        ctx.bezierCurveTo(s * 0.92, -s * 0.72, s * 1.12, s * 0.45, 0, s * 1.02);
        ctx.bezierCurveTo(-s * 1.12, s * 0.45, -s * 0.92, -s * 0.72, 0, -s * 2.35);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.beginPath();
        ctx.ellipse(-s * 0.28, -s * 0.15, s * 0.18, s * 0.42, -0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    function drawSplat(x, y, rad, lobes, color, scaleX = 1, scaleY = 1, alpha = 1) {
        if (rad <= 0.4 || alpha <= 0.01) return;
        const n = lobes.length;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(x, y);
        ctx.scale(scaleX, scaleY);

        const pts = [];
        for (let k = 0; k < n; k++) {
            const a = (k / n) * Math.PI * 2;
            const r = rad * lobes[k];
            pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * 0.88 });
        }

        ctx.fillStyle = color;
        ctx.beginPath();
        for (let k = 0; k < n; k++) {
            const cur = pts[k];
            const next = pts[(k + 1) % n];
            const mx = (cur.x + next.x) * 0.5;
            const my = (cur.y + next.y) * 0.5;
            if (k === 0) ctx.moveTo(mx, my);
            else ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
        }
        ctx.quadraticCurveTo(pts[0].x, pts[0].y, (pts[0].x + pts[1].x) * 0.5, (pts[0].y + pts[1].y) * 0.5);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
        ctx.beginPath();
        ctx.ellipse(-rad * 0.26, -rad * 0.24, rad * 0.26, rad * 0.16, -0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    // Дуга слияния кляксы в центральную жемчужную точку (плавный C-завиток как в референсе)
    function mergeArcPoint(d, u) {
        const dst = targetCenter();
        const swingX = Math.min(W * 0.28, 230);
        const liftY = Math.min(H * 0.22, 165);
        const p0 = { x: d.x, y: d.y };
        const p1 = { x: dst.x - swingX * (1.05 - d.i * 0.08), y: d.y - liftY * 0.45 };
        const p2 = { x: dst.x - swingX * 0.55, y: dst.y - liftY * 0.72 };
        const p3 = dst;
        return cubicPt(p0, p1, p2, p3, u);
    }

    function drawDropsAndMerge(t) {
        for (const d of drops) {
            if (t < d.t0) continue;

            // Фаза 1: падение капли сверху
            if (t < d.tLand) {
                const k = clamp((t - d.t0) / T.dropFall, 0, 1);
                const fallY = lerp(-36, d.y, Math.pow(k, 1.85));
                const stretch = 1 + 0.24 * k;
                drawTeardrop(d.x, fallY, d.rad, d.color, stretch);
                continue;
            }

            // Фаза 1b: упругое расплющивание в кляксу и покой в ряду до начала слияния
            if (t < d.m0) {
                const pk = clamp((t - d.tLand) / T.dropPop, 0, 1);
                const sx = pk < 1 ? 1 + 0.26 * Math.sin(pk * Math.PI) : 1;
                const sy = pk < 1 ? 1 - 0.16 * Math.sin(pk * Math.PI) : 1;
                drawSplat(d.x, d.y, d.rad, d.lobes, d.color, sx, sy, 1);
                continue;
            }

            // Фаза 2: движение по дуге к центру со светящимся шлейфом
            const raw = clamp((t - d.m0) / (T.mergeEnd - d.m0), 0, 1);
            if (raw >= 1) continue;
            const u = easeInOutCubic(raw);

            // Шлейф из тающих цветных бусин позади кляксы
            const steps = 8;
            for (let s = steps; s >= 1; s--) {
                const backRaw = clamp(raw - s * 0.032, 0, 1);
                if (backRaw <= 0) continue;
                const pt = mergeArcPoint(d, easeInOutCubic(backRaw));
                const fade = (1 - s / (steps + 1)) * (1 - raw * 0.55);
                const rr = d.rad * (0.48 - s * 0.032) * (1 - backRaw * 0.38);
                if (rr <= 0.6) continue;
                ctx.globalAlpha = fade * 0.52;
                ctx.fillStyle = d.color;
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, rr, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.globalAlpha = 1;

            const head = mergeArcPoint(d, u);
            const shrink = lerp(1, 0.36, u);
            if (u < 0.35) {
                const morph = u / 0.35;
                drawSplat(head.x, head.y, d.rad * shrink, d.lobes, d.color, lerp(1, 0.88, morph), lerp(1, 0.88, morph), 1);
            } else {
                const rr = d.rad * shrink * 0.86;
                const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, rr * 2.2);
                glow.addColorStop(0, d.color);
                glow.addColorStop(1, 'rgba(242, 167, 189, 0)');
                ctx.fillStyle = glow;
                ctx.beginPath();
                ctx.arc(head.x, head.y, rr * 2.2, 0, Math.PI * 2);
                ctx.fill();

                ctx.fillStyle = d.color;
                ctx.beginPath();
                ctx.arc(head.x, head.y, rr, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    function drawPearlAndFlash(t) {
        if (t < 1940) return;
        const dst = targetCenter();

        // Сходящаяся светящаяся жемчужная точка (1.94–2.42 с)
        if (t < 2460) {
            const grow = clamp((t - 1940) / 250, 0, 1);
            const fade = t < 2200 ? 1 : 1 - clamp((t - 2200) / 260, 0, 1);
            const orbR = lerp(4, 15, easeOutCubic(grow)) * (t > 2200 ? lerp(1, 1.45, 1 - fade) : 1);
            const aura = ctx.createRadialGradient(dst.x, dst.y, 0, dst.x, dst.y, orbR * 4.2);
            aura.addColorStop(0, `rgba(255, 248, 240, ${(0.95 * fade).toFixed(3)})`);
            aura.addColorStop(0.32, `rgba(242, 167, 189, ${(0.58 * fade).toFixed(3)})`);
            aura.addColorStop(1, 'rgba(242, 167, 189, 0)');
            ctx.fillStyle = aura;
            ctx.beginPath();
            ctx.arc(dst.x, dst.y, orbR * 4.2, 0, Math.PI * 2);
            ctx.fill();

            ctx.globalAlpha = fade;
            ctx.fillStyle = '#fff8f0';
            ctx.beginPath();
            ctx.arc(dst.x, dst.y, orbR, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
        }

        // Мягкая розовая вспышка раскрытия полумесяца (2.15–2.85 с)
        if (t >= T.bloomAt && t < 2900) {
            const fk = clamp((t - T.bloomAt) / 720, 0, 1);
            const maxR = clamp(Math.min(W, H) * 0.28, 120, 220);
            const rad = lerp(16, maxR, easeOutCubic(fk));
            const al = (1 - fk) * 0.48;
            const ring = ctx.createRadialGradient(dst.x, dst.y, rad * 0.15, dst.x, dst.y, rad);
            ring.addColorStop(0, `rgba(255, 243, 247, ${(al * 0.9).toFixed(3)})`);
            ring.addColorStop(0.5, `rgba(242, 167, 189, ${(al * 0.65).toFixed(3)})`);
            ring.addColorStop(1, 'rgba(242, 167, 189, 0)');
            ctx.fillStyle = ring;
            ctx.beginPath();
            ctx.arc(dst.x, dst.y, rad, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // Фаза 4 (3.85–4.50 с): акварельное окно из центра открывает живой сайт под заставкой
    function applyWatercolorReveal(t) {
        if (t < T.dissolveStart) return;
        const k = clamp((t - T.dissolveStart) / (T.dissolveEnd - T.dissolveStart), 0, 1);
        const e = k * k * (3 - 2 * k);
        const cx = W * 0.5;
        const cy = H * 0.48;
        const maxR = Math.hypot(W, H) * 0.66;
        const baseR = maxR * e;
        if (baseR < 2) return;

        const buildPath = scale => {
            const n = irisLobes.length;
            const pts = [];
            for (let i = 0; i < n; i++) {
                const a = (i / n) * Math.PI * 2;
                const lb = irisLobes[i];
                const wob = 1 + 0.11 * Math.sin(a * lb.freq + lb.phase + k * 2.2) * (1 - k * 0.45);
                const rr = baseR * scale * lb.amp * wob;
                pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
            }
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                const cur = pts[i];
                const next = pts[(i + 1) % n];
                const mx = (cur.x + next.x) * 0.5;
                const my = (cur.y + next.y) * 0.5;
                if (i === 0) ctx.moveTo(mx, my);
                else ctx.quadraticCurveTo(cur.x, cur.y, mx, my);
            }
            ctx.closePath();
        };

        // Вырезаем окно к сайту
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        buildPath(1);
        ctx.fillStyle = '#000';
        ctx.fill();

        // Мягкий акварельный розовый ободок по кромке бумажного просвета
        ctx.globalCompositeOperation = 'source-over';
        buildPath(1.015);
        ctx.strokeStyle = `rgba(242, 167, 189, ${(0.34 * (1 - k * 0.7)).toFixed(3)})`;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.restore();
    }

    if (calm) {
        drawPaper(0);
        emblem?.classList.add('is-bloom');
        return;
    }

    let t0 = 0;
    let bloomed = false;
    let dissolving = false;
    let stopped = false;

    function frame(now) {
        if (stopped) return;
        if (splash.classList.contains('is-skipping') || !splash.isConnected) {
            stopped = true;
            window.removeEventListener('resize', onResize);
            return;
        }
        if (!t0) t0 = now;
        const t = now - t0;

        if (!bloomed && t >= T.bloomAt) {
            bloomed = true;
            emblem?.classList.add('is-bloom');
        }
        if (!dissolving && t >= T.dissolveStart) {
            dissolving = true;
            splash.classList.add('is-dissolving');
        }

        drawPaper(t);
        drawDropsAndMerge(t);
        drawPearlAndFlash(t);
        applyWatercolorReveal(t);

        if (t >= T.dissolveEnd + 180) {
            stopped = true;
            window.removeEventListener('resize', onResize);
            return;
        }
        requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
}

runSplashPaint();
