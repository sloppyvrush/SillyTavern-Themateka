// Безопасный мост к API SillyTavern: чтение и сохранение тем (/api/themes/save, #themes),
// загрузка и переключение обоев (/api/backgrounds/all, /api/backgrounds/upload).

import { sanitizeStThemeObject } from './security.js';

/**
 * Возвращает контекст SillyTavern, если мы запущены внутри Таверны.
 * @returns {any|null}
 */
export function getStContext() {
    if (typeof window !== 'undefined' && window.SillyTavern && typeof window.SillyTavern.getContext === 'function') {
        try {
            return window.SillyTavern.getContext();
        } catch {
            return null;
        }
    }
    return null;
}

/**
 * Возвращает заголовки запроса с CSRF-токеном самой SillyTavern (только для локальных /api/* эндпоинтов Таверны).
 * @param {{ omitContentType?: boolean }} [opts]
 * @returns {Record<string, string>}
 */
function getStHeaders(opts = {}) {
    const ctx = getStContext();
    if (ctx && typeof ctx.getRequestHeaders === 'function') {
        return ctx.getRequestHeaders(opts);
    }
    return opts.omitContentType ? {} : { 'Content-Type': 'application/json' };
}

/**
 * Список имён всех локально установленных в SillyTavern тем (из селекта #themes).
 * @returns {string[]}
 */
export function getLocalStThemeNames() {
    if (typeof document === 'undefined') return [];
    const sel = document.getElementById('themes');
    if (!(sel instanceof HTMLSelectElement)) return [];
    return Array.from(sel.options)
        .map(o => String(o.value || '').trim())
        .filter(Boolean);
}

/**
 * Возвращает имя текущей активной темы SillyTavern.
 * @returns {string}
 */
export function getActiveStThemeName() {
    const ctx = getStContext();
    if (ctx && ctx.powerUserSettings && typeof ctx.powerUserSettings.theme === 'string') {
        return ctx.powerUserSettings.theme;
    }
    if (typeof document !== 'undefined') {
        const sel = document.getElementById('themes');
        if (sel instanceof HTMLSelectElement && sel.value) {
            return sel.value;
        }
    }
    return '';
}

/**
 * Снимает слепок текущих настроек активной темы пользователя в ST (для конструктора «Предложить тему»).
 * @param {string} [overrideName]
 * @returns {Promise<{ theme: Record<string, any>, warnings: string[] }>}
 */
export async function snapshotCurrentStTheme(overrideName) {
    const activeName = overrideName || getActiveStThemeName() || 'Моя тема';
    try {
        const puMod = await import('/scripts/power-user.js');
        if (typeof puMod.getThemeObject === 'function') {
            const raw = puMod.getThemeObject(activeName);
            return sanitizeStThemeObject(raw, activeName);
        }
    } catch {
        /* fallback через DOM ниже */
    }
    const ta = typeof document !== 'undefined' ? document.getElementById('customCSS') : null;
    const customCss = ta instanceof HTMLTextAreaElement ? ta.value : '';
    return sanitizeStThemeObject({ name: activeName, custom_css: customCss }, activeName);
}

/**
 * Проверяет, установлена ли уже тема с указанным именем в выпадающем списке #themes.
 * @param {string} stThemeName
 * @returns {boolean}
 */
export function isThemeInStDropdown(stThemeName) {
    if (!stThemeName) return false;
    return getLocalStThemeNames().includes(stThemeName);
}

/**
 * Переключает уже установленную в SillyTavern тему по имени через нативный селект #themes.
 * @param {string} stThemeName
 * @returns {boolean}
 */
export function selectExistingStTheme(stThemeName) {
    if (typeof document === 'undefined' || !stThemeName) return false;
    const sel = document.getElementById('themes');
    if (!(sel instanceof HTMLSelectElement)) return false;
    const opt = Array.from(sel.options).find(o => o.value === stThemeName);
    if (!opt) return false;

    sel.value = stThemeName;
    if (typeof window !== 'undefined' && window.jQuery) {
        window.jQuery(sel).val(stThemeName).trigger('change');
    } else {
        sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
}

/**
 * Устанавливает (или обновляет) JSON темы в SillyTavern и сразу применяет её без перезагрузки страницы.
 * @param {unknown} rawThemeJson
 * @param {{ fallbackName?: string, forceUpdate?: boolean }} [opts]
 * @returns {Promise<{ themeName: string, warnings: string[] }>}
 */
export async function installAndApplyStTheme(rawThemeJson, opts = {}) {
    const { theme: cleanTheme, warnings } = sanitizeStThemeObject(rawThemeJson, opts.fallbackName || 'Тема из витрины');
    const themeName = cleanTheme.name;

    const alreadyInDropdown = isThemeInStDropdown(themeName);

    // Если тема уже есть и обновление не требуется — просто переключаем её, не перезаписывая локальный файл пользователя
    if (alreadyInDropdown && !opts.forceUpdate) {
        selectExistingStTheme(themeName);
        return { themeName, warnings };
    }

    // Путь 1: нативный импорт через скрытый #ui_preset_import_file (добавляет объект прямо в приватный массив themes[] в power-user.js)
    const fileInput = typeof document !== 'undefined' ? document.getElementById('ui_preset_import_file') : null;
    if (!alreadyInDropdown && fileInput instanceof HTMLInputElement && typeof DataTransfer !== 'undefined') {
        try {
            const jsonText = JSON.stringify(cleanTheme, null, 2);
            const file = new File([jsonText], `${themeName}.json`, { type: 'application/json' });
            const dt = new DataTransfer();
            dt.items.add(file);
            fileInput.files = dt.files;

            if (typeof window !== 'undefined' && window.jQuery) {
                window.jQuery(fileInput).trigger('change');
            } else {
                fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            }

            // Ждём появления опции в #themes (до 600 мс)
            for (let i = 0; i < 12; i++) {
                await new Promise(r => setTimeout(r, 50));
                if (isThemeInStDropdown(themeName)) {
                    selectExistingStTheme(themeName);
                    return { themeName, warnings };
                }
            }
        } catch {
            /* переходим к прямому сохранению через /api/themes/save */
        }
    }

    // Путь 2: прямое сохранение через POST /api/themes/save + мгновенное применение свойств через power-user.js
    const saveResp = await fetch('/api/themes/save', {
        method: 'POST',
        headers: getStHeaders(),
        body: JSON.stringify(cleanTheme),
    });

    if (!saveResp.ok) {
        throw new Error(`Не удалось сохранить тему в SillyTavern (HTTP ${saveResp.status}).`);
    }

    const sel = typeof document !== 'undefined' ? document.getElementById('themes') : null;
    if (sel instanceof HTMLSelectElement && !isThemeInStDropdown(themeName)) {
        const opt = document.createElement('option');
        opt.value = themeName;
        opt.textContent = themeName;
        sel.appendChild(opt);
    }

    try {
        const puMod = await import('/scripts/power-user.js');
        if (puMod.power_user) {
            Object.assign(puMod.power_user, cleanTheme);
            puMod.power_user.theme = themeName;
        }
        if (typeof puMod.applyPowerUserSettings === 'function') {
            puMod.applyPowerUserSettings();
        }
    } catch {
        /* fallback через #customCSS */
    }

    if (sel instanceof HTMLSelectElement) {
        sel.value = themeName;
    }
    const ta = typeof document !== 'undefined' ? document.getElementById('customCSS') : null;
    if (ta instanceof HTMLTextAreaElement) {
        ta.value = cleanTheme.custom_css || '';
        if (typeof window !== 'undefined' && window.jQuery) {
            window.jQuery(ta).trigger('input');
        } else {
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    const ctx = getStContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }

    return { themeName, warnings };
}

/**
 * Получает список системных обоев из SillyTavern (/api/backgrounds/all).
 * @returns {Promise<Set<string>>}
 */
export async function fetchExistingStBackgrounds() {
    try {
        const resp = await fetch('/api/backgrounds/all', {
            method: 'POST',
            headers: getStHeaders(),
            body: JSON.stringify({}),
        });
        if (!resp.ok) return new Set();
        const data = await resp.json();
        const list = Array.isArray(data?.images) ? data.images : [];
        return new Set(
            list
                .map(item => (typeof item === 'string' ? item : item?.filename))
                .filter(Boolean)
        );
    } catch {
        return new Set();
    }
}

/**
 * Загружает файл обоев в папку backgrounds/ SillyTavern, если файла с таким именем там ещё нет.
 * @param {string} imageUrl
 * @param {string} targetFileName
 * @param {Set<string>} [existingSet]
 * @returns {Promise<string>} Итоговое имя файла обоев на сервере ST
 */
export async function ensureWallpaperUploaded(imageUrl, targetFileName, existingSet) {
    if (!imageUrl || !targetFileName) return '';
    const cleanName = targetFileName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').trim();
    if (!cleanName) return '';

    const known = existingSet || (await fetchExistingStBackgrounds());
    if (known.has(cleanName)) {
        return cleanName;
    }

    const imgResp = await fetch(imageUrl);
    if (!imgResp.ok) {
        throw new Error(`Не удалось загрузить файл обоев (${imgResp.status}).`);
    }
    const blob = await imgResp.blob();
    const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
    const file = new File([blob], cleanName, { type: mime });

    const formData = new FormData();
    formData.append('avatar', file);

    const upResp = await fetch('/api/backgrounds/upload', {
        method: 'POST',
        headers: getStHeaders({ omitContentType: true }),
        body: formData,
        cache: 'no-cache',
    });

    if (!upResp.ok) {
        throw new Error(`Не удалось сохранить обои в SillyTavern (${upResp.status}).`);
    }

    const savedName = (await upResp.text()).trim() || cleanName;
    known.add(savedName);

    try {
        const bgMod = await import('/scripts/backgrounds.js');
        if (typeof bgMod.getBackgrounds === 'function') {
            await bgMod.getBackgrounds();
        }
    } catch {
        /* галерея фонов обновится при открытии */
    }

    return savedName;
}

/**
 * Переключает глобальный фон в SillyTavern на указанный файл из папки backgrounds/.
 * @param {string} bgFileName
 * @returns {Promise<boolean>}
 */
export async function applyStBackgroundByName(bgFileName) {
    const clean = String(bgFileName || '').trim();
    if (!clean || typeof document === 'undefined') return false;

    // Если в галерее фонов ST уже отрисована плитка этого фона — кликаем её нативно
    const tiles = Array.from(document.querySelectorAll('#bg_menu_content .bg_example'));
    const matchingTile = tiles.find(el => el.getAttribute('bgfile') === clean);
    if (matchingTile instanceof HTMLElement) {
        matchingTile.click();
        return true;
    }

    const cssUrl = `url("backgrounds/${encodeURIComponent(clean)}")`;
    const bg1 = document.getElementById('bg1');
    if (bg1) {
        bg1.style.backgroundImage = cssUrl;
    }

    try {
        const bgMod = await import('/scripts/backgrounds.js');
        if (bgMod.background_settings) {
            bgMod.background_settings.name = clean;
            bgMod.background_settings.url = cssUrl;
        }
    } catch {
        /* используем фолбэк сохранения настроек */
    }

    const ctx = getStContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }
    return true;
}
