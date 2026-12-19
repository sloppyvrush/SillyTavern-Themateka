/* =====================================================================
   Свой ползунок прокрутки: карандашная нить по правому краю,
   пройденная часть закрашена розовыми чернилами, а ползунок — луна,
   которая растёт от тонкого серпика наверху до полной луны внизу.
   Тянется мышкой, клик по нити прыгает туда, рядом всплывает название раздела.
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
            <svg viewBox="-20 -20 40 40" class="scroller-moon">
                <defs>
                    <mask id="sc-moon-mask">
                        <rect x="-20" y="-20" width="40" height="40" fill="#fff" />
                        <circle class="sc-shadow" cx="-6" cy="-2" r="11" fill="#000" />
                    </mask>
                </defs>
                <circle r="11" class="sc-dark" />
                <circle r="11" class="sc-lit" mask="url(#sc-moon-mask)" />
                <circle r="11.6" class="sc-ring" />
            </svg>
            <span class="scroller-label hand"></span>
        </div>`;
    document.body.append(el);

    const svg = el.querySelector('.scroller-track');
    const base = el.querySelector('.sc-base');
    const ink = el.querySelector('.sc-ink');
    const thumb = el.querySelector('.scroller-thumb');
    const shadow = el.querySelector('.sc-shadow');
    const label = el.querySelector('.scroller-label');
    const THUMB = matchMedia("(hover: none), (max-width: 760px)").matches ? 22 : 34;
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
        ink.style.strokeDashoffset = String(1 - p);
        // фаза луны: тень уезжает влево-вверх — серпик растёт до полной луны
        const dx = -3.5 - p * 25;
        shadow.setAttribute('cx', dx.toFixed(2));
        shadow.setAttribute('cy', (-2 - p * 4).toFixed(2));
        el.style.setProperty('--p', p.toFixed(3));
        label.textContent = sectionAt(scrollY);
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
