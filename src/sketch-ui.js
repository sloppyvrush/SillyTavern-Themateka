// Скин «Скетчбук» витрины в таверне: тот же язык, что у сайта Тематеки —
// карандашные рамки, рисовашки, лисичка-хранительница. Всё рисуется после рендера
// поверх готовой разметки catalog-core, ничего в общих модулях не меняя.

import { initSketches } from './sketch.js';
import { doodle } from './doodles.js';

const ART_BASE = new URL('../site/art/', import.meta.url).href;

/** Какие элементы получают карандашную обводку и какую. */
const SKETCH_TARGETS = [
    ['.sttg-card-sheet', 'box'],
    ['.sttg-author-sheet', 'box'],
    ['.sttg-filters-panel', 'box-hatch'],
    ['.sttg-source-panel', 'box'],
    ['.sttg-installed-row', 'box-light'],
    ['.sttg-detail-dialog', 'box'],
    ['.sttg-submit-form', 'box'],
    ['.sttg-submit-preview-col .sttg-card', 'box-light'],
    ['.sttg-btn-primary', 'box-light'],
    ['.sttg-btn-lg', 'box-light'],
    ['.sttg-tab.is-active', 'underline'],
    ['.sttg-skin-btn.is-active', 'box-light'],
    ['.sttg-filter-chip.is-active', 'box-light'],
    ['.sttg-color-btn.is-active', 'circle'],
    ['.sttg-swatch-pill.is-active', 'box-light'],
    ['.sttg-search-box', 'line'],
    ['.sttg-close-modal-btn', 'circle'],
    ['.sttg-icon-close', 'circle'],
];

function ensureDefs() {
    if (document.getElementById('sttgSketchDefs')) return;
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
    document.body.appendChild(holder);
}

function headerDecorHtml() {
    return `
        <span class="sttg-sk-moon">${doodle('moon', 'st-header')}</span>
        <span class="sttg-sk-star s1">${doodle('star', 'st-h1')}</span>
        <span class="sttg-sk-star s2">${doodle('sparkle', 'st-h2')}</span>
        <span class="sttg-sk-star s3">${doodle('star', 'st-h3', { fill: 'fill-rose' })}</span>
        <span class="sttg-sk-jar" title="Жук-светлячок. Не выпускать!">${doodle('jar', 'st-header')}</span>
        <span class="sttg-sk-swatch">${doodle('swatch', 'st-header')}</span>`;
}

/**
 * Дорисовывает скин «Скетчбук» в витрине. Безопасно вызывать после каждого рендера:
 * всё, что уже нарисовано, повторно не трогается.
 * @param {ParentNode} root
 */
export function decorateSketchShell(root) {
    const shell = root?.querySelector?.('.sttg-shell[data-sttg-skin="sketch"]');
    if (!shell) return;
    ensureDefs();

    const decor = shell.querySelector('.sttg-sketch-decor');
    if (decor && !decor.childElementCount) decor.innerHTML = headerDecorHtml();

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
        icon.innerHTML = `<img class="sttg-sk-sleep" src="${ART_BASE}mascot-sleep.webp" alt="" loading="lazy" decoding="async" />`;
    });

    // Скотч на карточках
    shell.querySelectorAll('.sttg-card-sheet').forEach((sheet, i) => {
        if (sheet.querySelector(':scope > .sttg-sk-tape')) return;
        sheet.insertAdjacentHTML('afterbegin', `<span class="sttg-sk-tape t-${i % 3}"></span>`);
    });

    for (const [selector, kind] of SKETCH_TARGETS) {
        shell.querySelectorAll(selector).forEach((el, i) => {
            if (el.hasAttribute('data-sketch')) return;
            el.setAttribute('data-sketch', kind);
            el.setAttribute('data-seed', `${selector}:${i}:${(el.textContent || '').trim().slice(0, 24)}`);
        });
    }
    initSketches(shell, { instant: true });
}
