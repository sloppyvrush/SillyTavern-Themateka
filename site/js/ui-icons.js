// Авторские скетч-иконки для веб-сайта Тематеки (одинаковые на iOS/iPhone, Android и ПК — 0 системных эмодзи).

import { escapeHtml, normalizeCreatorUrl, isTelegramUrl, extractTelegramChannelTitle } from '../lib/security.js';

const SVG_BASE = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';

/**
 * Рукописный бумажный самолётик (замена системного ✈).
 * @returns {string}
 */
export function icoPlaneSvg() {
    return `<svg class="ui-ico ui-ico-plane" ${SVG_BASE}><path d="M21.3 3.3 C15.2 5.7 9.2 8.2 3.1 11.1 C2.5 11.4 2.6 12.15 3.25 12.35 L9.6 14.25 L12.45 20.5 C12.7 21.05 13.45 21.0 13.7 20.45 C16.3 14.7 18.9 9.1 21.55 3.85 C21.7 3.55 21.55 3.2 21.3 3.3 Z" /><path d="M9.6 14.25 Q15.2 9.4 21.1 3.7" /></svg>`;
}

/**
 * Диагональная скетч-стрелка наружу (замена системного ↗).
 * @returns {string}
 */
export function icoArrowUpRightSvg() {
    return `<svg class="ui-ico ui-ico-arrow-ur" ${SVG_BASE}><path d="M6.8 17.4 Q11.8 12.1 17.4 6.6" /><path d="M9.4 6.5 Q13.6 6.2 17.6 6.5 Q17.9 10.6 17.4 14.8" /></svg>`;
}

/**
 * Скетч-стрелка скачивания с плавным лотком (замена системного ⬇).
 * @returns {string}
 */
export function icoDownloadSvg() {
    return `<svg class="ui-ico ui-ico-dl" ${SVG_BASE}><path d="M12.1 3.8 Q11.8 9.2 12.0 14.6" /><path d="M7.6 10.8 Q9.8 13.2 12.0 15.1 Q14.3 13.1 16.5 10.6" /><path d="M4.2 15.8 C4.3 18.9 5.3 19.9 8.2 20.0 Q12.1 20.2 16.0 19.9 C18.8 19.8 19.7 18.8 19.8 15.8" /></svg>`;
}

/**
 * Лёгкая рукописная стрелка вправо (замена →).
 * @returns {string}
 */
export function icoArrowRightSvg() {
    return `<svg class="ui-ico ui-ico-arrow-r" ${SVG_BASE}><path d="M4.5 12.2 Q11.5 11.7 19.2 12.1" /><path d="M13.6 6.8 Q16.6 9.4 19.4 12.1 Q16.4 14.8 13.7 17.3" /></svg>`;
}

/**
 * Рукописное сердечко: контур или мягкая розовая заливка (замена ♡ / ♥).
 * @param {boolean} [filled=false]
 * @returns {string}
 */
export function icoHeartSvg(filled = false) {
    const cls = filled ? 'ui-ico ui-ico-heart is-filled' : 'ui-ico ui-ico-heart';
    const pathFill = filled ? ' fill="var(--ui-heart-fill, rgba(242, 167, 189, 0.42))"' : '';
    return `<svg class="${cls}" ${SVG_BASE}><path${pathFill} d="M12.1 20.1 C11.8 20.2 11.4 20.0 11.0 19.6 C6.5 15.9 3.3 12.8 3.2 8.7 C3.1 5.8 5.4 3.8 8.0 4.0 C9.8 4.1 11.1 5.1 12.0 6.5 C12.9 5.0 14.3 4.0 16.1 4.0 C18.7 4.0 20.9 6.0 20.8 8.9 C20.7 13.0 17.4 16.0 12.9 19.7 C12.6 19.9 12.3 20.1 12.1 20.1 Z" /></svg>`;
}

/**
 * Рукописная 4-лучевая звёздочка для быстрого мобильного меню.
 * @returns {string}
 */
export function icoStarSvg() {
    return `<svg class="ui-ico ui-ico-star" ${SVG_BASE}><path d="M12.1 2.8 C12.5 8.1 15.9 11.4 21.2 12.0 C15.8 12.6 12.5 15.8 11.9 21.2 C11.4 15.9 8.1 12.5 2.8 12.0 C8.2 11.4 11.5 8.2 12.1 2.8 Z" /></svg>`;
}

/**
 * Безопасная ссылка-кнопка на ТГК / канал автора с авторскими SVG-иконками вместо ✈ и ↗.
 * @param {unknown} rawUrl
 * @param {string} [channelTitle='']
 * @returns {string}
 */
export function renderSiteChannelLinkHtml(rawUrl, channelTitle = '') {
    const safe = normalizeCreatorUrl(rawUrl);
    if (!safe) return '';
    const isTg = isTelegramUrl(safe);
    const chTitle = extractTelegramChannelTitle(safe, channelTitle);
    const label = isTg ? 'ТГК' : 'Канал';
    const titleAttr = isTg
        ? (chTitle ? `Открыть Telegram-канал @${chTitle.replace(/^@/, '')}` : 'Открыть Telegram-канал автора')
        : 'Открыть канал автора';
    return `<a class="sttg-tgk-link site-tgk-btn" href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer" data-sttg-external-link="1" title="${escapeHtml(titleAttr)}">${icoPlaneSvg()}<span>${label}</span>${icoArrowUpRightSvg()}</a>`;
}
