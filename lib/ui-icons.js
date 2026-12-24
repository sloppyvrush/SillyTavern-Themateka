// Единый набор авторских рукописных скетч-иконок для расширения и витрины Тематеки
// (одинаково выглядят на Windows, iOS и Android — без чужеродных системных эмодзи).

const SVG_BASE = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"';

/**
 * Рукописный бумажный самолётик (замена системного ✈).
 * @returns {string}
 */
export function icoPlaneSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-plane" ${SVG_BASE}><path d="M21.3 3.3 C15.2 5.7 9.2 8.2 3.1 11.1 C2.5 11.4 2.6 12.15 3.25 12.35 L9.6 14.25 L12.45 20.5 C12.7 21.05 13.45 21.0 13.7 20.45 C16.3 14.7 18.9 9.1 21.55 3.85 C21.7 3.55 21.55 3.2 21.3 3.3 Z" /><path d="M9.6 14.25 Q15.2 9.4 21.1 3.7" /></svg>`;
}

/**
 * Диагональная скетч-стрелка наружу (замена системного ↗).
 * @returns {string}
 */
export function icoArrowUpRightSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-arrow-ur" ${SVG_BASE}><path d="M6.8 17.4 Q11.8 12.1 17.4 6.6" /><path d="M9.4 6.5 Q13.6 6.2 17.6 6.5 Q17.9 10.6 17.4 14.8" /></svg>`;
}

/**
 * Скетч-стрелка скачивания с плавным лотком (замена системного ⬇).
 * @returns {string}
 */
export function icoDownloadSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-dl" ${SVG_BASE}><path d="M12.1 3.8 Q11.8 9.2 12.0 14.6" /><path d="M7.6 10.8 Q9.8 13.2 12.0 15.1 Q14.3 13.1 16.5 10.6" /><path d="M4.2 15.8 C4.3 18.9 5.3 19.9 8.2 20.0 Q12.1 20.2 16.0 19.9 C18.8 19.8 19.7 18.8 19.8 15.8" /></svg>`;
}

/**
 * Рукописное сердечко: контур или мягкая розовая заливка (замена ♡ / ♥).
 * @param {boolean} [filled=false]
 * @returns {string}
 */
export function icoHeartSvg(filled = false) {
    const cls = filled ? 'sttg-ui-ico ui-ico ui-ico-heart is-filled' : 'sttg-ui-ico ui-ico ui-ico-heart';
    const pathFill = filled ? ' fill="var(--ui-heart-fill, rgba(242, 167, 189, 0.42))"' : '';
    return `<svg class="${cls}" ${SVG_BASE}><path${pathFill} d="M12.1 20.1 C11.8 20.2 11.4 20.0 11.0 19.6 C6.5 15.9 3.3 12.8 3.2 8.7 C3.1 5.8 5.4 3.8 8.0 4.0 C9.8 4.1 11.1 5.1 12.0 6.5 C12.9 5.0 14.3 4.0 16.1 4.0 C18.7 4.0 20.9 6.0 20.8 8.9 C20.7 13.0 17.4 16.0 12.9 19.7 C12.6 19.9 12.3 20.1 12.1 20.1 Z" /></svg>`;
}

/**
 * Лупа с лёгким скетч-завитком внутри (замена 🔍 / ⌕).
 * @returns {string}
 */
export function icoSearchSpiralSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-search" ${SVG_BASE}><path d="M10.8 3.9 C14.6 3.7 17.6 6.7 17.5 10.6 C17.4 14.4 14.4 17.3 10.5 17.3 C6.7 17.2 3.8 14.2 3.9 10.4 C4.0 6.6 7.0 4.0 10.8 3.9 Z" /><path d="M9.8 8.8 C11.2 8.0 12.8 8.9 12.6 10.4 C12.4 11.8 10.8 12.5 9.6 11.8" /><path d="M15.7 15.8 Q18.1 18.0 20.4 20.5" /></svg>`;
}

/**
 * Рукописный плюсик для создания/загрузки своей темы.
 * @returns {string}
 */
export function icoPlusSketchSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-plus" ${SVG_BASE}><path d="M12.2 4.8 Q11.8 12.0 12.0 19.2" /><path d="M4.8 12.1 Q12.1 11.8 19.2 12.2" /></svg>`;
}

/**
 * Закладка-флажок с узелком (замена 📌 / 🔗 для привязки темы к чату).
 * @returns {string}
 */
export function icoBookmarkPinSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-bookmark" ${SVG_BASE}><path d="M6.6 4.4 C6.7 3.6 7.4 3.2 8.4 3.2 Q12.0 3.0 15.8 3.3 C16.8 3.4 17.3 3.9 17.4 4.8 Q17.6 12.4 17.2 20.2 Q14.6 17.8 12.0 15.7 Q9.4 17.8 6.7 20.3 Q6.4 12.4 6.6 4.4 Z" /><path d="M9.5 7.6 Q12.0 7.4 14.5 7.7" /></svg>`;
}

/**
 * Четырёхлучевая искорка со звёздочкой (замена ⚡ / ✨ для анимаций).
 * @returns {string}
 */
export function icoSparkleAnimSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-sparkle" ${SVG_BASE}><path d="M11.2 3.2 C11.7 8.0 14.4 10.8 19.2 11.3 C14.4 11.8 11.7 14.6 11.1 19.4 C10.6 14.6 7.9 11.8 3.1 11.3 C7.9 10.8 10.6 8.0 11.2 3.2 Z" /><path d="M18.6 3.5 Q18.8 5.0 20.3 5.2 Q18.8 5.4 18.6 6.9 Q18.4 5.4 16.9 5.2 Q18.4 5.0 18.6 3.5 Z" /></svg>`;
}

/**
 * Спокойный полумесяц (замена 🧘 для «без анимаций»).
 * @returns {string}
 */
export function icoMoonCalmSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-moon" ${SVG_BASE}><path d="M14.2 3.6 C7.5 4.4 3.6 10.6 6.2 16.4 C8.4 21.1 14.6 22.4 19.1 18.6 C14.2 18.8 10.6 15.1 11.2 10.2 C11.6 7.3 12.6 5.2 14.2 3.6 Z" /><path d="M17.2 6.8 Q17.9 7.8 19.0 8.0 Q17.9 8.2 17.2 9.2" /></svg>`;
}

/**
 * Чистый листок скетчбука (замена ✨ для «минималистичная»).
 * @returns {string}
 */
export function icoMinimalSheetSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-sheet" ${SVG_BASE}><path d="M6.4 3.8 C6.5 3.3 7.0 3.0 7.7 3.0 Q12.0 2.9 16.3 3.2 C17.1 3.3 17.5 3.8 17.6 4.6 Q17.8 12.2 17.4 19.6 C17.3 20.4 16.8 20.8 16.0 20.8 Q11.9 21.0 7.8 20.7 C7.0 20.6 6.5 20.1 6.4 19.3 Q6.2 11.6 6.4 3.8 Z" /><path d="M9.4 9.0 Q12.0 8.7 14.6 9.1" /><path d="M9.4 13.4 Q11.4 13.2 13.2 13.5" /></svg>`;
}

/**
 * Кисточка художника (замена 🎨 для «детализированная»).
 * @returns {string}
 */
export function icoBrushDetailSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-brush" ${SVG_BASE}><path d="M19.6 4.2 C17.6 6.2 15.1 9.0 12.6 11.8 L11.0 10.3 C13.8 7.7 16.5 5.4 18.8 3.6 C19.3 3.2 20.0 3.8 19.6 4.2 Z" /><path d="M11.2 10.5 L12.5 11.9 C11.8 14.2 11.2 16.2 9.4 17.8 C7.7 19.4 5.5 19.6 3.7 19.4 C4.4 17.6 4.6 15.5 6.1 13.8 C7.6 12.1 9.4 11.3 11.2 10.5 Z" /></svg>`;
}

/**
 * Монитор компьютера (замена 🖥).
 * @returns {string}
 */
export function icoDesktopSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-desktop" ${SVG_BASE}><path d="M3.4 5.6 C3.5 4.8 4.1 4.4 4.9 4.4 Q12.0 4.2 19.2 4.5 C20.0 4.6 20.6 5.1 20.6 5.9 Q20.8 10.6 20.5 15.1 C20.4 15.9 19.8 16.4 19.0 16.4 Q12.0 16.6 5.0 16.3 C4.2 16.2 3.5 15.7 3.4 14.8 Q3.2 10.2 3.4 5.6 Z" /><path d="M12.0 16.5 Q11.9 18.3 12.0 20.0" /><path d="M8.2 20.2 Q12.0 19.9 15.8 20.2" /></svg>`;
}

/**
 * Телефон с чёрточкой снизу (замена 📱).
 * @returns {string}
 */
export function icoMobileSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-mobile" ${SVG_BASE}><path d="M7.6 4.0 C7.7 3.2 8.2 2.9 9.0 2.9 Q12.0 2.8 15.0 3.0 C15.8 3.1 16.4 3.6 16.4 4.4 Q16.6 12.1 16.3 19.8 C16.2 20.6 15.7 21.0 14.9 21.0 Q12.0 21.1 9.0 20.9 C8.2 20.8 7.6 20.3 7.6 19.5 Q7.4 11.8 7.6 4.0 Z" /><path d="M10.7 17.8 Q12.0 17.7 13.4 17.9" /></svg>`;
}

/**
 * Монитор + телефон (замена 🖥📱 для «ПК + телефон»).
 * @returns {string}
 */
export function icoDevicesBothSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-devices" ${SVG_BASE}><path d="M14.2 14.8 L4.4 14.7 C3.6 14.6 3.1 14.1 3.1 13.3 Q3.0 9.4 3.2 5.6 C3.3 4.8 3.9 4.4 4.7 4.4 Q10.8 4.2 16.9 4.5 C17.7 4.6 18.2 5.1 18.2 5.9 Q18.3 7.2 18.2 8.5" /><path d="M9.6 14.8 L9.6 17.8" /><path d="M6.8 18.0 Q9.6 17.8 12.3 18.0" /><path d="M14.6 10.6 C14.6 9.9 15.0 9.6 15.7 9.6 Q17.8 9.5 19.9 9.7 C20.6 9.8 21.0 10.2 21.0 10.9 Q21.1 15.1 20.9 19.2 C20.8 19.9 20.4 20.3 19.7 20.3 Q17.7 20.4 15.6 20.2 C15.0 20.1 14.6 19.7 14.6 19.0 Q14.4 14.8 14.6 10.6 Z" /><path d="M17.2 17.7 L18.4 17.7" /></svg>`;
}

/**
 * Рамка видео-заставки с треугольником воспроизведения (замена 🎬).
 * @returns {string}
 */
export function icoSplashPlaySvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-splash" ${SVG_BASE}><path d="M3.6 6.2 C3.7 5.2 4.3 4.7 5.4 4.7 Q12.0 4.5 18.7 4.8 C19.8 4.9 20.4 5.5 20.5 6.5 Q20.7 12.0 20.4 17.6 C20.3 18.6 19.7 19.2 18.6 19.2 Q12.0 19.4 5.3 19.1 C4.3 19.0 3.7 18.4 3.6 17.4 Q3.4 11.8 3.6 6.2 Z" /><path d="M10.1 8.8 Q13.1 10.5 15.6 12.0 Q13.0 13.6 10.0 15.2 Q9.8 12.0 10.1 8.8 Z" /></svg>`;
}

/**
 * Картина/рамка с горами и солнышком (замена 🖼 для обоев и галереи).
 * @returns {string}
 */
export function icoWallpaperFrameSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-wp" ${SVG_BASE}><path d="M3.8 5.4 C3.9 4.5 4.4 4.1 5.3 4.1 Q12.0 3.9 18.7 4.2 C19.6 4.3 20.2 4.8 20.3 5.7 Q20.5 12.0 20.2 18.4 C20.1 19.3 19.6 19.8 18.6 19.8 Q12.0 20.0 5.3 19.7 C4.4 19.6 3.9 19.1 3.8 18.2 Q3.6 11.8 3.8 5.4 Z" /><path d="M5.4 16.6 Q8.6 12.2 10.8 11.6 Q12.8 11.2 14.9 14.5 Q16.6 12.2 19.4 15.4" /><path d="M15.4 7.7 C16.3 7.7 16.9 8.3 16.9 9.1 C16.9 10.0 16.2 10.6 15.4 10.6 C14.6 10.6 14.0 9.9 14.0 9.1 C14.0 8.3 14.6 7.7 15.4 7.7 Z" /></svg>`;
}

/**
 * Рукописная папка с ушком (замена 📂 / 🗂 / 📚 / 📓).
 * @returns {string}
 */
export function icoFolderSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-folder" ${SVG_BASE}><path d="M3.4 6.8 C3.5 5.8 4.1 5.3 5.1 5.3 Q7.8 5.2 9.4 5.4 C10.3 5.5 10.9 6.6 11.6 7.4 Q15.3 7.3 19.0 7.6 C19.9 7.7 20.5 8.3 20.6 9.3 Q20.8 13.7 20.4 17.9 C20.3 18.8 19.7 19.3 18.7 19.3 Q12.0 19.5 5.2 19.2 C4.2 19.1 3.5 18.5 3.4 17.5 Q3.2 12.2 3.4 6.8 Z" /><path d="M3.8 10.4 Q12.0 10.0 20.2 10.4" /></svg>`;
}

/**
 * Круглая стрелка обновления (замена ↻).
 * @returns {string}
 */
export function icoRefreshSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-refresh" ${SVG_BASE}><path d="M19.3 11.8 C19.2 16.1 15.8 19.4 11.6 19.3 C7.4 19.2 4.3 15.8 4.4 11.7 C4.5 7.6 7.9 4.5 12.1 4.6 C14.9 4.7 17.3 6.2 18.6 8.5" /><path d="M19.2 4.6 Q19.1 7.0 18.7 9.0 Q16.6 8.7 14.5 8.5" /></svg>`;
}

/**
 * Рукописный колокольчик уведомлений (замена 🔔 / 🔕).
 * @param {boolean} [active=false]
 * @returns {string}
 */
export function icoBellSvg(active = false) {
    const cls = active ? 'sttg-ui-ico ui-ico ui-ico-bell is-active' : 'sttg-ui-ico ui-ico ui-ico-bell';
    const bellFill = active ? ' fill="var(--ui-bell-fill, rgba(242, 167, 189, 0.35))"' : '';
    const extra = active
        ? '<path d="M4.2 7.2 Q3.5 9.0 3.9 10.8" /><path d="M19.8 7.2 Q20.5 9.0 20.1 10.8" />'
        : '<path d="M4.4 4.6 Q12.0 12.1 19.6 19.4" />';
    return `<svg class="${cls}" ${SVG_BASE}><path${bellFill} d="M6.4 16.2 C7.3 14.3 7.3 11.9 7.6 9.8 C8.0 6.5 9.8 4.8 12.0 4.8 C14.3 4.8 16.0 6.6 16.4 9.8 C16.7 11.9 16.7 14.3 17.6 16.2 Q12.0 16.6 6.4 16.2 Z" /><path d="M10.1 17.4 C10.4 19.2 11.1 20.0 12.0 20.0 C12.9 20.0 13.6 19.2 13.9 17.4" />${extra}</svg>`;
}

/**
 * Рукописный карандашик (замена ✎).
 * @returns {string}
 */
export function icoEditPenSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-edit" ${SVG_BASE}><path d="M15.4 4.6 Q17.6 6.4 19.4 8.6 Q13.8 14.4 8.2 19.7 Q5.9 20.1 3.9 20.2 Q4.0 18.2 4.5 16.0 Q9.9 10.2 15.4 4.6 Z" /><path d="M13.2 6.8 Q15.3 8.7 17.2 10.8" /></svg>`;
}

/**
 * Мягкая скетч-шестерёнка настроек (замена ⚙).
 * @returns {string}
 */
export function icoGearSvg() {
    return `<svg class="sttg-ui-ico ui-ico ui-ico-gear" ${SVG_BASE}><path d="M12.0 8.9 C13.8 8.9 15.1 10.2 15.1 12.0 C15.1 13.8 13.7 15.1 12.0 15.1 C10.2 15.1 8.9 13.7 8.9 12.0 C8.9 10.2 10.3 8.9 12.0 8.9 Z" /><path d="M10.6 3.5 L13.4 3.5 L13.9 5.8 C14.6 6.1 15.2 6.5 15.8 7.0 L18.1 6.3 L19.5 8.7 L17.8 10.4 C17.9 11.4 17.9 12.5 17.8 13.5 L19.5 15.2 L18.1 17.6 L15.8 16.9 C15.2 17.4 14.6 17.8 13.9 18.1 L13.4 20.4 L10.6 20.4 L10.1 18.1 C9.4 17.8 8.8 17.4 8.2 16.9 L5.9 17.6 L4.5 15.2 L6.2 13.5 C6.1 12.5 6.1 11.4 6.2 10.4 L4.5 8.7 L5.9 6.3 L8.2 7.0 C8.8 6.5 9.4 6.1 10.1 5.8 Z" /></svg>`;
}

const SKETCH_CTRL_CIRCLE_PATH = 'M18.4 2.6 C27.2 2.2 33.9 8.7 33.5 17.9 C33.2 26.8 26.6 33.7 17.5 33.4 C8.8 33.1 2.1 26.4 2.5 17.3 C2.9 8.5 9.6 3.0 18.4 2.6 Z';

/**
 * Одиночная круглая скетч-кнопка закрытия: один органичный рукописный круг + скетч-крестик внутри.
 * @returns {string}
 */
export function icoSketchCloseSvg() {
    return `<svg class="sttg-sketch-ctrl-svg sttg-sketch-close-svg" viewBox="0 0 36 36" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${SKETCH_CTRL_CIRCLE_PATH}" fill="var(--sttg-ctrl-fill, rgba(244,237,230,0.06))" stroke="var(--sttg-ctrl-stroke, currentColor)" stroke-width="1.35" /><path d="M13.1 13.3 Q18.1 17.9 22.9 22.8" stroke="currentColor" stroke-width="1.7" /><path d="M22.8 13.1 Q17.9 18.1 13.2 22.9" stroke="currentColor" stroke-width="1.7" /></svg>`;
}

/**
 * Одиночная круглая скетч-кнопка настроек: тот же органичный рукописный круг + скетч-шестерёнка внутри.
 * @returns {string}
 */
export function icoSketchSettingsSvg() {
    return `<svg class="sttg-sketch-ctrl-svg sttg-sketch-gear-svg" viewBox="0 0 36 36" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${SKETCH_CTRL_CIRCLE_PATH}" fill="var(--sttg-ctrl-fill, rgba(244,237,230,0.06))" stroke="var(--sttg-ctrl-stroke, currentColor)" stroke-width="1.35" /><path d="M18.0 15.1 C19.6 15.1 20.9 16.4 20.9 18.0 C20.9 19.6 19.6 20.9 18.0 20.9 C16.4 20.9 15.1 19.6 15.1 18.0 C15.1 16.4 16.4 15.1 18.0 15.1 Z" stroke="currentColor" stroke-width="1.5" /><path d="M16.7 10.2 L19.3 10.2 L19.7 12.2 C20.4 12.4 21.0 12.8 21.5 13.2 L23.5 12.6 L24.8 14.8 L23.3 16.3 C23.4 17.1 23.4 18.9 23.3 19.7 L24.8 21.2 L23.5 23.4 L21.5 22.8 C21.0 23.2 20.4 23.6 19.7 23.8 L19.3 25.8 L16.7 25.8 L16.3 23.8 C15.6 23.6 15.0 23.2 14.5 22.8 L12.5 23.4 L11.2 21.2 L12.7 19.7 C12.6 18.9 12.6 17.1 12.7 16.3 L11.2 14.8 L12.5 12.6 L14.5 13.2 C15.0 12.8 15.6 12.4 16.3 12.2 Z" stroke="currentColor" stroke-width="1.45" /></svg>`;
}
