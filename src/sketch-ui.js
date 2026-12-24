// Скин «Скетчбук» витрины в таверне: тот же язык, что у сайта Тематеки —
// карандашные рамки, рисовашки, лисичка-хранительница. Всё рисуется после рендера
// поверх готовой разметки catalog-core, ничего в общих модулях не меняя.

import { initSketches } from './sketch.js';
import { doodle } from './doodles.js';

const ART_BASE = new URL('../site/art/', import.meta.url).href;

/** Какие элементы получают карандашную обводку и какую (только структурные — без сотен мелких SVG на кнопках). */
const SKETCH_TARGETS = [
    ['.sttg-card-sheet', 'box'],
    ['.sttg-author-sheet', 'box'],
    ['.sttg-filters-panel', 'box-hatch'],
    ['.sttg-source-panel', 'box'],
    ['.sttg-installed-row', 'box-light'],
    ['.sttg-detail-dialog', 'box'],
    ['.sttg-local-form', 'box'],
    ['.sttg-chat-bind-panel', 'box-light'],
    ['.sttg-tab.is-active', 'underline'],
    ['.sttg-quick-add.is-active', 'underline'],
    ['.sttg-quick-chat', 'box-light'],
    ['.sttg-search-box', 'line'],
    ['.sttg-tog-box', 'box-light'],
    ['.sttg-sort-ring', 'circle'],
    ['.sttg-detail-wp-card', 'box-light'],
];

function ensureDefs(root) {
    const docRoot = root?.getRootNode?.() || document;
    const mountTarget = docRoot instanceof ShadowRoot ? docRoot : document.body;
    if (docRoot.getElementById?.('sttgSketchDefs') || mountTarget?.querySelector?.('#sttgSketchDefs')) return;
    const holder = document.createElement('div');
    holder.id = 'sttgSketchDefs';
    holder.setAttribute('aria-hidden', 'true');
    holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
    holder.innerHTML = `<svg width="0" height="0" focusable="false"><defs>
        <radialGradient id="ddGlow">
            <stop offset="0" stop-color="#e9f3ff" stop-opacity="0.95"/>
            <stop offset="0.25" stop-color="#b8d4ea" stop-opacity="0.55"/>
            <stop offset="0.6" stop-color="#f2a7bd" stop-opacity="0.16"/>
            <stop offset="1" stop-color="#f2a7bd" stop-opacity="0"/>
        </radialGradient>
    </defs></svg>`;
    mountTarget.appendChild(holder);
}

/**
 * Декор шапки «Скетчбука»: одна ровная провисающая карандашная нить и 4 статичных подвески
 * (звёздочка, большой полумесяц, сердечко, маленький полумесяц со звёздочкой).
 * Каждая подвеска и её вертикальная нитка нарисованы в ОДНОМ общем SVG строго по оси x = 22
 * через точные кубические кривые Безье (без вырожденных дуг A), поэтому подвески не рвутся и не съезжают.
 */
function buildUnifiedCharmSvg(kind, threadLen) {
    const L = Math.max(8, Math.round(threadLen));
    const hookY = L + 1.5;
    let body = '';
    let h = L + 26;
    if (kind === 'star') {
        const cy = hookY + 10.5;
        body = `
            <path d="M 22 ${cy - 9.5} C 22.4 ${cy - 4.2} 25.0 ${cy - 1.2} 31.2 ${cy} C 25.0 ${cy + 1.2} 22.4 ${cy + 4.2} 22 ${cy + 9.5} C 21.6 ${cy + 4.2} 19.0 ${cy + 1.2} 12.8 ${cy} C 19.0 ${cy - 1.2} 21.6 ${cy - 4.2} 22 ${cy - 9.5} Z"
                  fill="#dce8f5" fill-opacity="0.93" stroke="rgba(244,237,230,0.92)" stroke-width="1.2" stroke-linejoin="round" />
            <circle cx="22" cy="${cy}" r="1.35" fill="#fffaf5" />`;
        h = cy + 11;
    } else if (kind === 'moon') {
        // Большой изящный серп (~22px высотой), верхний рог ровно под колечком (x = 22)
        const top = hookY + 1.4;
        body = `
            <path d="M 22 ${top} C 8.0 ${top + 2.2} 8.2 ${top + 21.0} 28.6 ${top + 20.6} C 16.2 ${top + 18.2} 15.2 ${top + 5.4} 22 ${top} Z"
                  fill="#f4ede6" fill-opacity="0.95" stroke="rgba(244,237,230,0.96)" stroke-width="1.05" stroke-linejoin="round" />
            <path d="M 15.2 ${top + 8.4} C 14.3 ${top + 12.2} 16.1 ${top + 16.5} 21.2 ${top + 18.3}"
                  fill="none" stroke="rgba(242,167,189,0.58)" stroke-width="1.05" stroke-linecap="round" />`;
        h = top + 22;
    } else if (kind === 'heart') {
        const top = hookY + 1.8;
        body = `
            <path d="M 22 ${top + 13.5} C 15.2 ${top + 9.0} 13.2 ${top + 5.2} 14.0 ${top + 2.4} C 14.9 ${top - 0.8} 19.4 ${top - 0.6} 22 ${top + 3.2} C 24.6 ${top - 0.6} 29.1 ${top - 0.8} 30.0 ${top + 2.4} C 30.8 ${top + 5.2} 28.8 ${top + 9.0} 22 ${top + 13.5} Z"
                  fill="#f2a7bd" fill-opacity="0.94" stroke="rgba(244,237,230,0.9)" stroke-width="1.1" stroke-linejoin="round" />
            <path d="M 16.8 ${top + 3.2} C 16.6 ${top + 4.8} 17.2 ${top + 6.2} 18.3 ${top + 7.2}"
                  fill="none" stroke="rgba(255,250,245,0.55)" stroke-width="0.95" stroke-linecap="round" />`;
        h = top + 15;
    } else {
        // Маленький полумесяц (~15px) + 4-лучевая звёздочка справа
        const top = hookY + 1.4;
        const sx = 29.2;
        const sy = top + 6.4;
        body = `
            <path d="M 22 ${top} C 12.6 ${top + 1.6} 12.8 ${top + 14.8} 26.8 ${top + 14.4} C 18.2 ${top + 12.6} 17.6 ${top + 3.8} 22 ${top} Z"
                  fill="#f7d6e1" fill-opacity="0.93" stroke="rgba(244,237,230,0.9)" stroke-width="0.95" stroke-linejoin="round" />
            <path d="M ${sx} ${sy - 3.6} C ${sx + 0.2} ${sy - 1.4} ${sx + 1.2} ${sy - 0.4} ${sx + 3.5} ${sy} C ${sx + 1.2} ${sy + 0.4} ${sx + 0.2} ${sy + 1.4} ${sx} ${sy + 3.6} C ${sx - 0.2} ${sy + 1.4} ${sx - 1.2} ${sy + 0.4} ${sx - 3.5} ${sy} C ${sx - 1.2} ${sy - 0.4} ${sx - 0.2} ${sy - 1.4} ${sx} ${sy - 3.6} Z"
                  fill="#e9f3ff" />`;
        h = top + 16;
    }
    const vbH = Math.ceil(h + 6);
    return `<svg class="sttg-sk-charm-svg" width="44" height="${vbH}" viewBox="0 0 44 ${vbH}" aria-hidden="true" focusable="false">
        <line x1="22" y1="0" x2="22" y2="${L}" stroke="rgba(244,237,230,0.6)" stroke-width="1" stroke-linecap="round" />
        <circle cx="22" cy="${hookY}" r="1.4" fill="none" stroke="rgba(244,237,230,0.75)" stroke-width="0.9" />
        ${body}
    </svg>`;
}

function headerDecorHtml() {
    const sag = t => 6 + 15 * Math.sin(Math.PI * t) - 2 * t;
    const pts = [];
    for (let k = 0; k <= 40; k++) {
        const t = k / 40;
        pts.push(`${(t * 1000).toFixed(1)} ${sag(t).toFixed(2)}`);
    }
    const thread = `M ${pts.join(' L ')}`;
    const charms = [
        { t: 0.36, len: 12, kind: 'star' },
        { t: 0.47, len: 10, kind: 'moon' },
        { t: 0.59, len: 13, kind: 'heart' },
        { t: 0.70, len: 16, kind: 'moon-mini' },
    ]
        .map(
            c => `<span class="sttg-sk-charm-unit" style="left:${(c.t * 100).toFixed(2)}%;top:${((sag(c.t) / 60) * 100).toFixed(2)}%;">${buildUnifiedCharmSvg(c.kind, c.len)}</span>`
        )
        .join('');
    return `
        <span class="sttg-sk-glow g1"></span><span class="sttg-sk-glow g2"></span>
        <div class="sttg-sk-garland-wrap" aria-hidden="true">
            <svg class="sttg-sk-garland" viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true"><path d="${thread}" /></svg>
            ${charms}
        </div>`;
}

/**
 * Дорисовывает скин «Скетчбук» в витрине. Безопасно вызывать после каждого рендера:
 * всё, что уже нарисовано, повторно не трогается.
 * @param {ParentNode} root
 */
export function decorateSketchShell(root) {
    const shell = root?.querySelector?.('.sttg-shell[data-sttg-skin="sketch"]');
    if (!shell) return;
    ensureDefs(shell);

    const decor = shell.querySelector('.sttg-sketch-decor');
    if (decor && !decor.childElementCount) decor.innerHTML = headerDecorHtml();

    // Статичный карандашный разделитель под панелью фильтров (0 анимаций)
    shell.querySelectorAll('.sttg-sketch-divider').forEach(divider => {
        if (divider.childElementCount) return;
        divider.innerHTML = `${doodle('sparkle', 'div-l')}${doodle('moon', 'div-m')}${doodle('sparkle', 'div-r')}`;
    });

    // Лисичка выглядывает из-за подвала витрины
    const footer = shell.querySelector('.sttg-footer-bar');
    if (footer && !footer.querySelector('.sttg-sk-peek')) {
        // лисичка лежит лапками на стопке скетчбуков — опора нарисована, а не висит в воздухе
        footer.insertAdjacentHTML(
            'afterbegin',
            `<span class="sttg-sk-peek" aria-hidden="true"><span class="sttg-sk-books">${doodle('books', 'ext-foot')}</span><img src="${ART_BASE}mascot-peek.webp" alt="" loading="lazy" decoding="async" /></span>`
        );
    }

    // Пустой результат: дремлющий лисёнок вместо лупы
    shell.querySelectorAll('.sttg-empty-box .sttg-empty-icon').forEach(icon => {
        if (icon.dataset.skDone) return;
        icon.dataset.skDone = '1';
        icon.innerHTML = `<span class="sttg-sk-sleepy"><img class="sttg-sk-sleep" src="${ART_BASE}mascot-sleep.webp" alt="" loading="lazy" decoding="async" /><span class="sttg-zzz" aria-hidden="true"><i>z</i><i>z</i><i>Z</i></span></span>`;
    });

    // Статичный скотч на карточках тем и авторов
    shell.querySelectorAll('.sttg-card-sheet, .sttg-author-sheet').forEach((sheet, i) => {
        if (sheet.querySelector(':scope > .sttg-sk-tape')) return;
        sheet.insertAdjacentHTML('afterbegin', `<span class="sttg-sk-tape t-${i % 3}"></span>`);
    });

    // Удаляем устаревшие .sk-layer, если элемент перестал подходить под SKETCH_TARGETS или сменил тип рамки
    const desiredTargets = new Map();
    for (const [selector, kind] of SKETCH_TARGETS) {
        shell.querySelectorAll(selector).forEach(el => {
            if (!desiredTargets.has(el)) desiredTargets.set(el, kind);
        });
    }
    shell.querySelectorAll('[data-sketch]').forEach(el => {
        const nextKind = desiredTargets.get(el);
        if (nextKind && el.getAttribute('data-sketch') === nextKind) return;
        el.querySelector(':scope > svg.sk-layer')?.remove();
        el.removeAttribute('data-sketch');
        el.removeAttribute('data-seed');
        el.classList.remove('sk-on');
        delete el.__skSize;
    });

    for (const [selector, kind] of SKETCH_TARGETS) {
        shell.querySelectorAll(selector).forEach((el, i) => {
            if (el.hasAttribute('data-sketch')) return;
            el.setAttribute('data-sketch', kind);
            el.setAttribute('data-seed', `${selector}:${i}:${(el.textContent || '').trim().slice(0, 24)}`);
        });
    }
    initSketches(shell, { instant: true, observeResize: true });
}
