// Эффекты «Ночной мастерской»: лунная пыль, искорки за курсором, «дрожащая» линия рисовашек,
// появление при прокрутке, помощница-лисичка и пасхалки.

import { doodle } from './doodles.js';
import { hasArt, getTimeOfDaySlot } from './art.js';
import { initScroller } from './scroller.js';

const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const SECRET_KEY = 'themateka_secrets_v1';
const SECRET_TOTAL = 6;

let secrets = new Set();
try {
    secrets = new Set(JSON.parse(localStorage.getItem(SECRET_KEY) || '[]'));
} catch {
    secrets = new Set();
}

/* ---------- Тост и реплики ---------- */

let toastTimer = 0;
export function toast(text) {
    const el = document.querySelector('[data-toast]');
    if (!el) return;
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), 3400);
}

/* ---------- Лисичка говорит: текст набирается, рот открывается ---------- */
// Эмоции — отдельные картинки в art/manifest.json (mascot-avatar-happy, -wink, -surprised,
// -talk, -talk-open). Каких нет — та эмоция просто не меняется, а «разговор» изображается
// лёгким покачиванием мордочки.

let sayTimer = 0;
let typeTimer = 0;
let mouthTimer = 0;
let sayToken = 0;

function helperEl() {
    return document.querySelector('[data-act="helper"]');
}

export function setMood(mood = '') {
    const h = helperEl();
    if (!h) return;
    h.classList.remove('mood-happy', 'mood-wink', 'mood-surprised');
    if (mood) h.classList.add(`mood-${mood}`);
}

function setTalking(on) {
    const h = helperEl();
    if (!h) return;
    h.classList.toggle('is-talking', on);
    clearInterval(mouthTimer);
    h.classList.remove('mouth-open');
    if (on && !reduce()) {
        mouthTimer = setInterval(() => {
            if (h.__mouthHold) return;
            h.classList.toggle('mouth-open');
        }, 120);
    }
}

export function say(text, ms = 4800, mood = '') {
    const b = document.querySelector('[data-bubble]');
    const h = helperEl();
    if (!b) return;
    const token = ++sayToken;
    clearTimeout(sayTimer);
    clearTimeout(typeTimer);
    b.setAttribute('aria-label', text);
    // невидимая копия фразы держит размер пузыря, чтобы он не «прыгал» при наборе
    b.innerHTML = '<span class="bubble-ghost" aria-hidden="true"></span><span class="bubble-live"><span class="bubble-text"></span><span class="bubble-caret" aria-hidden="true"></span></span>';
    b.querySelector('.bubble-ghost').textContent = text;
    const out = b.querySelector('.bubble-text');
    b.hidden = false;
    requestAnimationFrame(() => b.classList.add('is-on'));
    setMood(mood);
    const finish = () => {
        setTalking(false);
        b.classList.add('is-done');
        sayTimer = setTimeout(() => {
            if (token !== sayToken) return;
            b.classList.remove('is-on', 'is-done');
            setMood(h?.matches(':hover') ? 'happy' : '');
            setTimeout(() => token === sayToken && (b.hidden = true), 300);
        }, ms);
    };
    if (reduce()) {
        out.textContent = text;
        finish();
        return;
    }
    b.classList.remove('is-done');
    setTalking(true);
    const chars = [...text];
    let k = 0;
    const tick = () => {
        if (token !== sayToken) return;
        const ch = chars[k++];
        out.textContent += ch;
        if (k >= chars.length) return finish();
        // паузы на знаках препинания: рот закрывается, как при вдохе
        const pause = /[.!?…]/.test(ch) ? 260 : /[,;:—–]/.test(ch) ? 140 : ch === ' ' ? 34 : 26;
        if (h) {
            h.__mouthHold = pause > 100;
            if (h.__mouthHold) h.classList.remove('mouth-open');
        }
        typeTimer = setTimeout(tick, pause);
    };
    tick();
}

export function registerSecret(id, text) {
    const fresh = !secrets.has(id);
    secrets.add(id);
    try {
        localStorage.setItem(SECRET_KEY, JSON.stringify([...secrets]));
    } catch {
        /* приватный режим */
    }
    if (text) say(`${text}${fresh ? `  (секретов: ${secrets.size} из ${SECRET_TOTAL})` : ''}`, 6000, 'wink');
}

/* ---------- Появление при прокрутке ---------- */

let io = null;
export function revealIn(root = document) {
    const els = root.querySelectorAll('[data-reveal]:not(.is-in)');
    if (reduce() || !('IntersectionObserver' in window)) {
        els.forEach(el => el.classList.add('is-in'));
        return;
    }
    if (!io) {
        io = new IntersectionObserver(
            entries => {
                entries.forEach(e => {
                    if (e.isIntersecting) {
                        e.target.classList.add('is-in');
                        io.unobserve(e.target);
                    }
                });
            },
            { rootMargin: '0px 0px -6% 0px' }
        );
    }
    els.forEach(el => io.observe(el));
}

function splitTitle() {
    document.querySelectorAll('[data-split]').forEach(el => {
        const text = el.textContent || '';
        el.innerHTML = [...text].map((ch, i) => `<span class="ch" aria-hidden="true" style="--k:${i}">${ch === ' ' ? '&nbsp;' : ch}</span>`).join('');
        requestAnimationFrame(() => el.classList.add('is-in'));
    });
}

/* ---------- Лунная пыль ---------- */

function dust() {
    const cv = document.getElementById('dust');
    if (!(cv instanceof HTMLCanvasElement)) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    let W = 0;
    let H = 0;
    let parts = [];
    const cols = ['244,237,230', '184,212,234', '242,167,189'];
    function resize() {
        W = window.innerWidth;
        H = window.innerHeight;
        cv.width = Math.round(W * dpr);
        cv.height = Math.round(H * dpr);
        cv.style.width = `${W}px`;
        cv.style.height = `${H}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const n = Math.min(70, Math.round((W * H) / 26000));
        parts = Array.from({ length: n }, () => ({
            x: Math.random() * W,
            y: Math.random() * H,
            r: 0.5 + Math.random() * 1.6,
            vy: -(0.05 + Math.random() * 0.22),
            ph: Math.random() * Math.PI * 2,
            sp: 0.004 + Math.random() * 0.012,
            c: cols[(Math.random() * cols.length) | 0],
            star: Math.random() < 0.14,
        }));
    }
    function star(x, y, s) {
        ctx.beginPath();
        ctx.moveTo(x, y - s);
        ctx.quadraticCurveTo(x, y, x + s, y);
        ctx.quadraticCurveTo(x, y, x, y + s);
        ctx.quadraticCurveTo(x, y, x - s, y);
        ctx.quadraticCurveTo(x, y, x, y - s);
        ctx.fill();
    }
    function frame() {
        ctx.clearRect(0, 0, W, H);
        for (const p of parts) {
            p.ph += p.sp;
            p.y += p.vy;
            p.x += Math.sin(p.ph) * 0.18;
            if (p.y < -10) {
                p.y = H + 10;
                p.x = Math.random() * W;
            }
            const a = 0.18 + 0.5 * (0.5 + 0.5 * Math.sin(p.ph * 2.3));
            ctx.fillStyle = `rgba(${p.c},${a.toFixed(3)})`;
            if (p.star) star(p.x, p.y, p.r * 3.2);
            else {
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
    resize();
    window.addEventListener('resize', resize);
    if (reduce()) {
        frame();
        return;
    }
    let raf = 0;
    const loop = () => {
        frame();
        raf = requestAnimationFrame(loop);
    };
    loop();
    document.addEventListener('visibilitychange', () => {
        cancelAnimationFrame(raf);
        if (!document.hidden) loop();
    });
}

/* ---------- Искорки за курсором ---------- */

function sparkTrail() {
    if (reduce() || !window.matchMedia('(pointer: fine)').matches) return;
    let last = 0;
    let lx = 0;
    let ly = 0;
    let alive = 0;
    window.addEventListener(
        'pointermove',
        e => {
            const now = performance.now();
            if (now - last < 50 || Math.hypot(e.clientX - lx, e.clientY - ly) < 16 || alive > 22) return;
            if (document.documentElement.classList.contains('lb-open')) return;
            last = now;
            lx = e.clientX;
            ly = e.clientY;
            const s = document.createElement('span');
            s.className = `spark spark-${(Math.random() * 3) | 0}`;
            s.style.left = `${e.clientX}px`;
            s.style.top = `${e.clientY}px`;
            s.style.setProperty('--dx', `${(Math.random() * 30 - 15).toFixed(0)}px`);
            s.style.setProperty('--dy', `${(10 + Math.random() * 26).toFixed(0)}px`);
            s.style.setProperty('--sz', `${(6 + Math.random() * 8).toFixed(0)}px`);
            document.body.appendChild(s);
            alive++;
            setTimeout(() => {
                s.remove();
                alive--;
            }, 950);
        },
        { passive: true }
    );
}

/* ---------- «Дрожащая» линия (line boil) ---------- */

function boil() {
    const noise = document.getElementById('boilNoise');
    if (!noise || reduce()) return;
    let visible = true;
    const hero = document.querySelector('.hero');
    if (hero && 'IntersectionObserver' in window) {
        new IntersectionObserver(es => (visible = es[0].isIntersecting)).observe(hero);
    }
    let seed = 1;
    setInterval(() => {
        if (!visible || document.hidden) return;
        seed = (seed % 5) + 1;
        noise.setAttribute('seed', String(seed));
    }, 160);
}

/* ---------- Подпись и приветствия по времени суток ---------- */

export const TIME_KICKERS = {
    morning: 'доброе утро · архив только проснулся',
    day: 'привет · светлый час для новой темы',
    evening: 'добрый вечер · зажглись огоньки в мастерской',
    night: 'ты тоже не спишь? архив открыт',
};

export const TIME_GREETINGS = {
    morning: 'Доброе утро! Чай ещё тёплый, а свежие темы уже разложены — тыкни в любое превью, откроется на весь экран.',
    day: 'Привет! Самое время полистать витрину — тыкни в любое превью, и оно откроется на весь экран.',
    evening: 'Добрый вечер! В мастерской уже зажглись огоньки — присмотри себе новую тему, стрелками удобно листать.',
    night: 'Не спишь? Я тоже, сторожу банку со светлячками. Тыкни в любое превью — откроется на весь экран.',
};

export function getTimeKicker(date = new Date()) {
    return TIME_KICKERS[getTimeOfDaySlot(date)] || TIME_KICKERS.day;
}

export function getTimeGreeting(date = new Date()) {
    return TIME_GREETINGS[getTimeOfDaySlot(date)] || TIME_GREETINGS.day;
}

function nightKicker() {
    const el = document.querySelector('[data-night-kicker]');
    if (!el) return;
    el.textContent = getTimeKicker();
}

/* ---------- Пасхалка: жук-светлячок ---------- */

let beetleOut = false;
function releaseBeetle(fromEl) {
    if (beetleOut) return;
    beetleOut = true;
    const jar = fromEl.closest('.stage-jar');
    jar?.classList.add('is-empty');
    const r0 = fromEl.getBoundingClientRect();
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'beetle-fly';
    b.setAttribute('aria-label', 'Поймать жука');
    b.innerHTML = doodle('beetle', 'fly');
    document.body.appendChild(b);
    let x = r0.left + r0.width / 2;
    let y = r0.top + r0.height / 2;
    const t0 = performance.now();
    const seedA = Math.random() * 10;
    const seedB = Math.random() * 10;
    let caught = false;
    let raf = 0;
    let homing = false;
    const W = () => window.innerWidth;
    const H = () => window.innerHeight;
    const step = now => {
        const t = (now - t0) / 1000;
        if (!homing && t > 16) homing = true;
        let tx;
        let ty;
        if (homing) {
            const jr = jar?.getBoundingClientRect();
            tx = jr ? jr.left + jr.width / 2 : W() / 2;
            ty = jr ? jr.top + jr.height * 0.6 : H() / 2;
        } else {
            tx = W() * (0.5 + 0.38 * Math.sin(t * 0.7 + seedA) * Math.cos(t * 0.23 + seedB));
            ty = H() * (0.5 + 0.34 * Math.sin(t * 0.53 + seedB) * Math.cos(t * 0.31));
        }
        const k = homing ? 0.06 : 0.025;
        const nx = x + (tx - x) * k;
        const ny = y + (ty - y) * k;
        const ang = Math.atan2(ny - y, nx - x) * (180 / Math.PI) + 90;
        x = nx;
        y = ny;
        b.style.transform = `translate(${x - 22}px, ${y - 22}px) rotate(${ang.toFixed(0)}deg)`;
        if (Math.random() < 0.35) {
            const s = document.createElement('span');
            s.className = `spark spark-${(Math.random() * 3) | 0}`;
            s.style.left = `${x}px`;
            s.style.top = `${y}px`;
            s.style.setProperty('--dx', `${(Math.random() * 20 - 10).toFixed(0)}px`);
            s.style.setProperty('--dy', `${(Math.random() * 20).toFixed(0)}px`);
            s.style.setProperty('--sz', '7px');
            document.body.appendChild(s);
            setTimeout(() => s.remove(), 950);
        }
        if (homing && Math.hypot(tx - x, ty - y) < 6) {
            done(false);
            return;
        }
        raf = requestAnimationFrame(step);
    };
    const done = wasCaught => {
        cancelAnimationFrame(raf);
        b.classList.add('is-gone');
        setTimeout(() => b.remove(), 400);
        jar?.classList.remove('is-empty');
        beetleOut = false;
        if (wasCaught) {
            let n = 0;
            try {
                n = (Number(localStorage.getItem('themateka_beetles')) || 0) + 1;
                localStorage.setItem('themateka_beetles', String(n));
            } catch {
                n = 1;
            }
            registerSecret('beetle', `Поймала! Жук вернулся в банку. Всего поймано: ${n} ✦`);
        } else {
            say('Жук нагулялся и сам вернулся домой.');
        }
    };
    b.addEventListener('click', () => {
        if (caught) return;
        caught = true;
        done(true);
    });
    say('Ой! Жук сбежал. Поймай его, пока не улетел обратно…', 4800, 'surprised');
    if (reduce()) {
        b.style.transform = `translate(${W() / 2}px, ${H() / 2}px)`;
        return;
    }
    raf = requestAnimationFrame(step);
}

/* ---------- Пасхалки на клавиатуре ---------- */

const WORDS = {
    лиса: 'Фыр! Звала? Я тут, сторожу банку со светлячками.',
    лисичка: 'Фыр! Звала? Я тут, сторожу банку со светлячками.',
    fox: 'Фыр! Кто-то сказал fox? Я не fox, я кицунэ.',
    кицунэ: 'Три хвоста — три кисточки. Удобно, когда рисуешь темы ночью.',
    kitsune: 'Три хвоста — три кисточки. Удобно, когда рисуешь темы ночью.',
    слоппи: 'Слоппи сейчас рисует новую тему. Не мешай, а то всё будет в блёстках.',
    sloppy: 'Слоппи сейчас рисует новую тему. Не мешай, а то всё будет в блёстках.',
};
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];

function peek() {
    const p = document.querySelector('[data-peek]');
    if (!p || !hasArt('mascot-peek')) return;
    p.classList.add('is-on');
    setTimeout(() => p.classList.remove('is-on'), 3800);
}

function starfall() {
    if (reduce()) return;
    for (let i = 0; i < 46; i++) {
        const s = document.createElement('span');
        s.className = `fall spark-${i % 3}`;
        s.style.left = `${Math.random() * 100}vw`;
        s.style.setProperty('--d', `${(Math.random() * 1.6).toFixed(2)}s`);
        s.style.setProperty('--t', `${(2.2 + Math.random() * 2).toFixed(2)}s`);
        s.style.setProperty('--sz', `${(6 + Math.random() * 12).toFixed(0)}px`);
        document.body.appendChild(s);
        setTimeout(() => s.remove(), 5200);
    }
}

function keys() {
    let buf = '';
    let kon = [];
    window.addEventListener('keydown', e => {
        const t = e.target;
        if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        if (document.documentElement.classList.contains('lb-open')) return;
        const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        kon.push(k === 'и' ? 'b' : k === 'ф' ? 'a' : k);
        kon = kon.slice(-KONAMI.length);
        if (kon.join(',') === KONAMI.join(',')) {
            kon = [];
            const on = document.documentElement.classList.toggle('sketch-mode');
            starfall();
            registerSecret('konami', on ? 'Звездопад! И всё снова в карандаше — режим эскиза ✎' : 'Краски вернулись. Режим эскиза выключен.');
            return;
        }
        if (e.key.length !== 1) return;
        buf = (buf + e.key.toLowerCase()).slice(-12);
        for (const w of Object.keys(WORDS)) {
            if (buf.endsWith(w)) {
                buf = '';
                peek();
                registerSecret('word', WORDS[w]);
                break;
            }
        }
    });
}

/* ---------- Луна в логотипе ---------- */

function logoMoon() {
    const logo = document.querySelector('.logo');
    if (!logo) return;
    let clicks = [];
    logo.addEventListener('click', () => {
        const now = Date.now();
        clicks = clicks.filter(t => now - t < 2200);
        clicks.push(now);
        logo.style.setProperty('--phase', String(clicks.length));
        logo.classList.remove('wiggle');
        void logo.offsetWidth;
        logo.classList.add('wiggle');
        if (clicks.length >= 5) {
            clicks = [];
            const on = document.documentElement.classList.toggle('full-moon');
            registerSecret('moon', on ? 'Полнолуние! Луна стала ярче, а у лисиц в такие ночи растёт четвёртый хвост… шучу.' : 'Луна снова растущая.');
        }
    });
}

/* ---------- Лапка в подвале ---------- */

function pawCursor() {
    const btn = document.querySelector('[data-act="paw"]');
    if (!btn) return;
    let timer = 0;
    const stamp = e => {
        if (!document.documentElement.classList.contains('paw-mode')) return;
        const s = document.createElement('span');
        s.className = 'pawprint';
        s.style.left = `${e.clientX}px`;
        s.style.top = `${e.clientY + window.scrollY}px`;
        s.style.setProperty('--r', `${(Math.random() * 50 - 25).toFixed(0)}deg`);
        s.innerHTML = doodle('paw', `p${Math.random()}`);
        document.body.appendChild(s);
        setTimeout(() => s.remove(), 4200);
    };
    btn.addEventListener('click', e => {
        e.stopPropagation();
        document.documentElement.classList.add('paw-mode');
        registerSecret('paw', 'Лапки! Теперь каждый клик оставляет след. На полминутки.');
        clearTimeout(timer);
        timer = setTimeout(() => document.documentElement.classList.remove('paw-mode'), 30000);
    });
    document.addEventListener('click', stamp);
}

/* ---------- Помощница ---------- */

const PHRASES = [
    'В полноэкранном режиме клавиша M переключает ПК и телефон.',
    'Цветные капли на карточке — перекрасы одной темы. Попробуй!',
    'Хочешь свою тему в альбоме? Напиши боту @SloppyHelper_bot.',
    'Двойной клик по превью — лупа. Можно рассмотреть каждую пуговку.',
    'Говорят, тут спрятано несколько секретов. Я ничего не говорила.',
    'Расширение ставит тему и обои в таверну в один клик. Без ручного копирования.',
];

function helper() {
    const btn = document.querySelector('[data-act="helper"]');
    if (!btn) return;
    let i = 0;
    btn.addEventListener('pointerenter', () => !btn.classList.contains('is-talking') && setMood('happy'));
    btn.addEventListener('pointerleave', () => !btn.classList.contains('is-talking') && setMood(''));
    btn.addEventListener('click', () => {
        const s = secrets.size;
        const phrases = [getTimeGreeting(), ...PHRASES];
        if (i > 0 && i % 4 === 0 && s > 0) say(`Секретов найдено: ${s} из ${SECRET_TOTAL}. ${s === SECRET_TOTAL ? 'Все! Ты настоящая хранительница архива ✦' : 'Ищи дальше ✦'}`);
        else {
            const idx = i % phrases.length;
            say(phrases[idx], 4800, idx === 0 ? 'happy' : '');
        }
        i++;
        btn.classList.remove('hop');
        void btn.offsetWidth;
        btn.classList.add('hop');
    });
    // кнопка «наверх» появляется, когда ушли вниз
    const onScroll = () => btn.classList.toggle('is-low', window.scrollY > 600);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
}

function consoleHello() {
    try {
        console.log(
            '%c  /\\_/\\   ✦ Тематека\n ( ˘ᵕ˘ )  архив тем SillyTavern\n  > 🫙 <   psst: тут спрятано 6 секретов',
            'color:#f2a7bd;font:14px/1.5 monospace;'
        );
    } catch {
        /* нет консоли */
    }
}

export function initFx() {
    splitTitle();
    nightKicker();
    dust();
    sparkTrail();
    boil();
    keys();
    logoMoon();
    pawCursor();
    helper();
    initScroller();
    consoleHello();
    document.addEventListener('click', e => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        const jar = t.closest('[data-act="release-beetle"]');
        if (jar) releaseBeetle(jar);
    });
}
