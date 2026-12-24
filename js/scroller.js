/* =====================================================================
   Свой ползунок прокрутки: по правому краю идёт пунктир, а ползунок —
   карандаш, который сам «прорисовывает» за собой линию, пока листаешь.
   При быстрой прокрутке он наклоняется, на остановке чуть покачивается.
   Тянется мышкой, клик по пунктиру прыгает туда, рядом — название раздела.
   ===================================================================== */

const SECTIONS = [
    ['top', 'начало'],
    ['showcase', 'витрина'],
    ['authors', 'авторы'],
    ['submit', 'прислать тему'],
];

function wobblePath(h, seed = 7) {
    // слегка дрожащая вертикальная линия, как от руки
    let d = 'M 9 0';
    let s = seed;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const step = 46;
    for (let y = step; y <= h + step; y += step) {
        const x = 9 + (rnd() - 0.5) * 3.2;
        const cx = 9 + (rnd() - 0.5) * 4.4;
        d += ` Q ${cx.toFixed(2)} ${(y - step / 2).toFixed(1)} ${x.toFixed(2)} ${Math.min(y, h).toFixed(1)}`;
    }
    return d;
}

export function initScroller() {
    const root = document.documentElement;
    if (document.querySelector('.scroller')) return;
    root.classList.add('has-scroller');

    const el = document.createElement('div');
    el.className = 'scroller';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `
        <svg class="scroller-track" preserveAspectRatio="none">
            <path class="sc-base" pathLength="1" />
            <path class="sc-ink" pathLength="1" />
        </svg>
        <div class="scroller-thumb">
            <svg viewBox="-14 -92 28 100" class="scroller-pencil">
                <g class="sp-wobble">
                    <path d="M0 6 L-6.5 -16 L6.5 -16 Z" fill="#e8c9a0"/>
                    <path d="M0 6 L-2.4 -1.6 L2.4 -1.6 Z" fill="#3a2b33"/>
                    <path d="M-6.5 -16 L-4.3 -18 L-2.2 -16 L0 -18 L2.2 -16 L4.3 -18 L6.5 -16" fill="none" stroke="#f2a7bd" stroke-width="1.4" stroke-linejoin="round"/>
                    <rect x="-6.5" y="-74" width="13" height="57" rx="1.5" class="sp-body"/>
                    <rect x="-6.5" y="-74" width="4.3" height="57" fill="#fff" opacity="0.28"/>
                    <rect x="2.2" y="-74" width="4.3" height="57" fill="#000" opacity="0.16"/>
                    <rect x="-7" y="-84" width="14" height="11" rx="1.6" fill="#cfd6df"/>
                    <path d="M-7 -80.5 H7 M-7 -77 H7" stroke="#9aa3ad" stroke-width="1"/>
                    <rect x="-6.5" y="-92" width="13" height="9" rx="4.5" fill="#eb8fae"/>
                </g>
            </svg>
            <span class="scroller-label hand"></span>        </div>`;
    document.body.append(el);

    const svg = el.querySelector('.scroller-track');
    const base = el.querySelector('.sc-base');
    const ink = el.querySelector('.sc-ink');
    const thumb = el.querySelector('.scroller-thumb');
    const wobble = el.querySelector('.sp-wobble');
    let lastY = scrollY;
    let lean = 0;
    const label = el.querySelector('.scroller-label');
    const THUMB = matchMedia("(hover: none), (max-width: 760px)").matches ? 42 : 66; // высота карандаша, кончик внизу
    let trackH = 0;
    let dragging = false;
    let dragOffset = 0;
    let hideTimer = 0;

    const maxScroll = () => Math.max(1, root.scrollHeight - innerHeight);

    function layout() {
        trackH = el.clientHeight;
        svg.setAttribute('viewBox', `0 0 18 ${trackH}`);
        const d = wobblePath(trackH);
        base.setAttribute('d', d);
        ink.setAttribute('d', d);
        el.classList.toggle('is-off', root.scrollHeight <= innerHeight + 4);
        paint();
    }

    function sectionAt(y) {
        let name = SECTIONS[0][1];
        for (const [id, title] of SECTIONS) {
            const s = document.getElementById(id);
            if (s && s.getBoundingClientRect().top + scrollY - innerHeight * 0.4 <= y) name = title;
        }
        return name;
    }

    function paint() {
        const p = Math.min(1, Math.max(0, scrollY / maxScroll()));
        const y = p * (trackH - THUMB);
        thumb.style.transform = `translateY(${y.toFixed(1)}px)`;
        // линия прорисована ровно до кончика карандаша
        const tip = trackH ? (y + THUMB - 2) / trackH : 0;
        ink.style.strokeDashoffset = String(1 - Math.min(1, tip));
        // наклон от скорости прокрутки: вниз — кончик отстаёт, вверх — наоборот
        const v = scrollY - lastY;
        lastY = scrollY;
        lean = Math.max(-16, Math.min(16, lean * 0.6 + v * 0.35));
        wobble.style.transform = `rotate(${(-lean).toFixed(2)}deg)`;
        el.style.setProperty('--p', p.toFixed(3));
        label.textContent = sectionAt(scrollY);
        clearTimeout(paint.settle);
        paint.settle = setTimeout(() => {
            lean = 0;
            wobble.style.transform = 'rotate(0deg)';
        }, 140);
    }

    function wake() {
        el.classList.add('is-awake');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => !dragging && el.classList.remove('is-awake'), 1400);
    }

    function scrollToPointer(clientY) {
        const rect = el.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (clientY - rect.top - dragOffset) / (trackH - THUMB)));
        scrollTo({ top: p * maxScroll(), behavior: 'instant' });
    }

    thumb.addEventListener('pointerdown', e => {
        dragging = true;
        dragOffset = e.clientY - thumb.getBoundingClientRect().top;
        thumb.setPointerCapture(e.pointerId);
        el.classList.add('is-drag', 'is-awake');
        e.preventDefault();
    });
    thumb.addEventListener('pointermove', e => dragging && scrollToPointer(e.clientY));
    const stop = () => {
        dragging = false;
        el.classList.remove('is-drag');
        wake();
    };
    thumb.addEventListener('pointerup', stop);
    thumb.addEventListener('pointercancel', stop);
    svg.addEventListener('pointerdown', e => {
        dragOffset = THUMB / 2;
        const rect = el.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (e.clientY - rect.top - THUMB / 2) / (trackH - THUMB)));
        scrollTo({ top: p * maxScroll(), behavior: 'smooth' });
    });

    let raf = 0;
    addEventListener(
        'scroll',
        () => {
            wake();
            if (!raf)
                raf = requestAnimationFrame(() => {
                    raf = 0;
                    paint();
                });
        },
        { passive: true }
    );
    addEventListener('resize', layout);
    new ResizeObserver(() => layout()).observe(document.body);
    layout();
}
