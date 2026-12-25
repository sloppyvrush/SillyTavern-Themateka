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
 * Сворачивает #customCSS (display: none !important) ДО записи большого CSS в textarea,
 * чтобы браузер не зависал на раскладке/переносе 1.3 МБ текста.
 */
export function collapseCustomCssTextareaBeforeSwitch() {
    if (typeof document === 'undefined') return;
    const ta = document.getElementById('customCSS');
    const taWrap = document.getElementById('CustomCSS-textAreaBlock');
    if (ta) ta.classList.add('pt-css-collapsed');
    if (taWrap) taWrap.classList.add('pt-css-collapsed');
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

    collapseCustomCssTextareaBeforeSwitch();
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
    collapseCustomCssTextareaBeforeSwitch();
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

    let appliedViaPu = false;
    try {
        const puMod = await import('/scripts/power-user.js');
        if (puMod.power_user) {
            Object.assign(puMod.power_user, cleanTheme);
            puMod.power_user.theme = themeName;
        }
        if (typeof puMod.applyPowerUserSettings === 'function') {
            puMod.applyPowerUserSettings();
            appliedViaPu = true;
        }
    } catch {
        /* fallback через #customCSS */
    }

    if (sel instanceof HTMLSelectElement) {
        sel.value = themeName;
    }
    if (!appliedViaPu) {
        const ta = typeof document !== 'undefined' ? document.getElementById('customCSS') : null;
        if (ta instanceof HTMLTextAreaElement) {
            ta.value = cleanTheme.custom_css || '';
            if (typeof window !== 'undefined' && window.jQuery) {
                window.jQuery(ta).trigger('input');
            } else {
                ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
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

const ALLOWED_WALLPAPER_MIME_TO_EXT = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
};
const ALLOWED_WALLPAPER_EXT_RE = /\.(?:jpe?g|png|webp|gif)$/i;

/**
 * Загружает файл обоев в папку backgrounds/ SillyTavern, если файла с таким именем там ещё нет.
 * @param {string} imageUrl
 * @param {string} targetFileName
 * @param {Set<string>} [existingSet]
 * @returns {Promise<string>} Итоговое имя файла обоев на сервере ST
 */
export async function ensureWallpaperUploaded(imageUrl, targetFileName, existingSet) {
    if (!imageUrl || !targetFileName) return '';
    let cleanName = String(targetFileName)
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
        .replace(/^\.+/, '')
        .trim();
    if (!cleanName) return '';

    const known = existingSet || (await fetchExistingStBackgrounds());
    if (ALLOWED_WALLPAPER_EXT_RE.test(cleanName) && known.has(cleanName)) {
        return cleanName;
    }

    const isCrossOrigin =
        /^https?:\/\//i.test(imageUrl) &&
        (typeof location === 'undefined' || !imageUrl.startsWith(`${location.origin}/`));
    const imgResp = await fetch(imageUrl, {
        referrerPolicy: 'no-referrer',
        ...(isCrossOrigin ? { credentials: 'omit' } : {}),
    });
    if (!imgResp.ok) {
        throw new Error(`Не удалось загрузить файл обоев (${imgResp.status}).`);
    }
    const blob = await imgResp.blob();
    const mime = String(blob.type || '').split(';')[0].trim().toLowerCase();
    const extForMime = ALLOWED_WALLPAPER_MIME_TO_EXT[mime];
    if (!extForMime) {
        throw new Error(
            `Неподдерживаемый тип файла обоев (${mime || 'неизвестен'}): разрешены только JPEG, PNG, WebP и GIF.`,
        );
    }

    if (!ALLOWED_WALLPAPER_EXT_RE.test(cleanName)) {
        const baseName = cleanName.replace(/\.[^.]+$/, '') || 'wallpaper';
        cleanName = `${baseName}${extForMime}`;
    }
    if (known.has(cleanName)) {
        return cleanName;
    }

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

    const current = await getCurrentStBackgroundName();
    if (current && current === clean) return true;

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

/**
 * Возвращает стабильный ключ текущего открытого чата (персонаж/группа + chatId) или '' на главном экране.
 * @returns {string}
 */
export function getCurrentChatKey() {
    return getCurrentChatInfo().chatKey;
}

/**
 * Возвращает подробную информацию о текущем открытом чате / персонаже в SillyTavern.
 * @returns {{ isOpenChat: boolean, chatKey: string, characterKey: string, characterName: string, chatLabel: string }}
 */
export function getCurrentChatInfo() {
    const empty = { isOpenChat: false, chatKey: '', characterKey: '', characterName: '', chatLabel: '' };
    const ctx = getStContext();
    if (!ctx) return empty;

    let rawChatId = typeof ctx.chatId === 'string' && ctx.chatId.trim() ? ctx.chatId.trim() : '';
    if (!rawChatId && typeof ctx.getCurrentChatId === 'function') {
        try {
            const c = ctx.getCurrentChatId();
            if (typeof c === 'string' && c.trim()) rawChatId = c.trim();
        } catch {
            /* ignore */
        }
    }

    if (ctx.groupId) {
        const grp = Array.isArray(ctx.groups) ? ctx.groups.find(g => String(g?.id) === String(ctx.groupId)) : null;
        const characterName = String(grp?.name || ctx.name2 || 'Группа').trim();
        const characterKey = `group:${ctx.groupId}`;
        const chatKey = rawChatId ? `${characterKey}:${rawChatId}` : characterKey;
        return {
            isOpenChat: true,
            chatKey,
            characterKey,
            characterName,
            chatLabel: rawChatId || characterName,
        };
    }

    const chId = ctx.characterId;
    if (chId !== undefined && chId !== null && chId !== '' && Array.isArray(ctx.characters) && ctx.characters[chId]) {
        const ch = ctx.characters[chId];
        const avatar = String(ch.avatar || chId);
        const characterName = String(ctx.name2 || ch.name || 'Персонаж').trim();
        const characterKey = `char:${avatar}`;
        const chatKey = rawChatId ? `${characterKey}:${rawChatId}` : characterKey;
        return {
            isOpenChat: true,
            chatKey,
            characterKey,
            characterName,
            chatLabel: rawChatId || characterName,
        };
    }

    if (rawChatId) {
        return {
            isOpenChat: true,
            chatKey: `chat:${rawChatId}`,
            characterKey: '',
            characterName: String(ctx.name2 || rawChatId).trim(),
            chatLabel: rawChatId,
        };
    }
    return empty;
}

/**
 * Возвращает массив имён всех файлов обоев, загруженных в SillyTavern (/api/backgrounds/all).
 * @returns {Promise<string[]>}
 */
export async function listStBackgroundDetails() {
    try {
        const resp = await fetch('/api/backgrounds/all', {
            method: 'POST',
            headers: getStHeaders(),
            body: JSON.stringify({}),
        });
        if (!resp.ok) return [];
        const data = await resp.json();
        const list = Array.isArray(data?.images) ? data.images : [];
        return list
            .map(item => (typeof item === 'string' ? item : item?.filename))
            .filter(Boolean);
    } catch {
        return [];
    }
}

/**
 * Возвращает имя текущего активного файла обоев в SillyTavern (из background_settings или #bg1).
 * @returns {string}
 */
export async function getCurrentStBackgroundName() {
    try {
        const bgMod = await import('/scripts/backgrounds.js');
        if (bgMod.background_settings?.name) {
            return String(bgMod.background_settings.name);
        }
    } catch {
        /* fallback через #bg1 */
    }
    if (typeof document !== 'undefined') {
        const bg1 = document.getElementById('bg1');
        const m = String(bg1?.style?.backgroundImage || '').match(/backgrounds\/([^"')]+)/i);
        if (m) return decodeURIComponent(m[1]);
    }
    return '';
}

/**
 * Загружает Blob изображения в папку backgrounds/ SillyTavern.
 * @param {Blob} blob
 * @param {string} targetFileName
 * @param {Set<string>} [existingSet]
 * @returns {Promise<string>}
 */
export async function uploadWallpaperBlobToSt(blob, targetFileName, existingSet) {
    if (!blob || !targetFileName) return '';
    let cleanName = String(targetFileName)
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
        .replace(/^\.+/, '')
        .trim();
    if (!cleanName) return '';
    const known = existingSet || (await fetchExistingStBackgrounds());
    if (ALLOWED_WALLPAPER_EXT_RE.test(cleanName) && known.has(cleanName)) {
        return cleanName;
    }
    const mime = String(blob.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const extForMime = ALLOWED_WALLPAPER_MIME_TO_EXT[mime] || '.jpg';
    if (!ALLOWED_WALLPAPER_EXT_RE.test(cleanName)) {
        cleanName = `${cleanName.replace(/\.[^.]+$/, '') || 'wallpaper'}${extForMime}`;
    }
    if (known.has(cleanName)) return cleanName;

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
        /* ok */
    }
    return savedName;
}

// ---------------------------------------------------------------------------
// ТИХОЕ ОБНОВЛЕНИЕ ТЕМЫ (БЕЗ ПРИМЕНЕНИЯ) И НЕРАЗРУШАЮЩИЙ ОВЕРЛЕЙ ДЛЯ ЧАТОВ
// ---------------------------------------------------------------------------

const updatedThemeCache = new Map();
let stSettingsThemesCache = null;

const ST_THEME_ROOT_VARS = [
    '--SmartThemeBodyColor',
    '--SmartThemeCheckboxBgColorR',
    '--SmartThemeCheckboxBgColorG',
    '--SmartThemeCheckboxBgColorB',
    '--SmartThemeCheckboxBgColorA',
    '--SmartThemeEmColor',
    '--SmartThemeUnderlineColor',
    '--SmartThemeQuoteColor',
    '--SmartThemeBlurTintColor',
    '--SmartThemeChatTintColor',
    '--SmartThemeUserMesBlurTintColor',
    '--SmartThemeBotMesBlurTintColor',
    '--SmartThemeShadowColor',
    '--SmartThemeBorderColor',
    '--blurStrength',
    '--shadowWidth',
    '--fontScale',
];

const ST_THEME_COLOR_VAR_MAP = [
    ['main_text_color', '--SmartThemeBodyColor', true],
    ['italics_text_color', '--SmartThemeEmColor', false],
    ['underline_text_color', '--SmartThemeUnderlineColor', false],
    ['quote_text_color', '--SmartThemeQuoteColor', false],
    ['blur_tint_color', '--SmartThemeBlurTintColor', false],
    ['chat_tint_color', '--SmartThemeChatTintColor', false],
    ['user_mes_blur_tint_color', '--SmartThemeUserMesBlurTintColor', false],
    ['bot_mes_blur_tint_color', '--SmartThemeBotMesBlurTintColor', false],
    ['shadow_color', '--SmartThemeShadowColor', false],
    ['border_color', '--SmartThemeBorderColor', false],
];

let activeChatOverlayThemeName = '';
let savedMainRootVars = null;
let activeChatOverlayBgName = '';

function applyThemeVarsToRoot(cleanTheme, rootStyle) {
    if (!rootStyle || !cleanTheme) return;
    for (const [key, cssVar, isMain] of ST_THEME_COLOR_VAR_MAP) {
        const val = cleanTheme[key];
        if (typeof val === 'string' && val.trim()) {
            rootStyle.setProperty(cssVar, val);
            if (isMain) {
                const m = val.match(/\(([^)]+)\)/);
                if (m) {
                    const parts = m[1].split(',').map(s => s.trim());
                    if (parts.length >= 3) {
                        rootStyle.setProperty('--SmartThemeCheckboxBgColorR', parts[0]);
                        rootStyle.setProperty('--SmartThemeCheckboxBgColorG', parts[1]);
                        rootStyle.setProperty('--SmartThemeCheckboxBgColorB', parts[2]);
                        if (parts[3] !== undefined) {
                            rootStyle.setProperty('--SmartThemeCheckboxBgColorA', parts[3]);
                        }
                    }
                }
            }
        }
    }
    if (cleanTheme.blur_strength !== undefined && cleanTheme.blur_strength !== null && cleanTheme.blur_strength !== '') {
        rootStyle.setProperty('--blurStrength', String(cleanTheme.blur_strength));
    }
    if (cleanTheme.shadow_width !== undefined && cleanTheme.shadow_width !== null && cleanTheme.shadow_width !== '') {
        rootStyle.setProperty('--shadowWidth', String(cleanTheme.shadow_width));
    }
    if (cleanTheme.font_scale !== undefined && cleanTheme.font_scale !== null && cleanTheme.font_scale !== '') {
        rootStyle.setProperty('--fontScale', String(cleanTheme.font_scale));
    }
}

/**
 * Сохраняет обновлённый JSON темы на диск SillyTavern БЕЗ переключения активной темы и БЕЗ изменения обоев.
 * @param {unknown} rawThemeJson
 * @param {{ fallbackName?: string }} [opts]
 * @returns {Promise<{ themeName: string, theme: Record<string, any>, warnings: string[] }>}
 */
export async function saveStThemeWithoutApplying(rawThemeJson, opts = {}) {
    const { theme: cleanTheme, warnings } = sanitizeStThemeObject(rawThemeJson, opts.fallbackName || 'Тема из витрины');
    const themeName = cleanTheme.name;

    const saveResp = await fetch('/api/themes/save', {
        method: 'POST',
        headers: getStHeaders(),
        body: JSON.stringify(cleanTheme),
    });
    if (!saveResp.ok) {
        throw new Error(`Не удалось сохранить обновление темы в SillyTavern (HTTP ${saveResp.status}).`);
    }

    updatedThemeCache.set(themeName, cleanTheme);
    if (Array.isArray(stSettingsThemesCache)) {
        const idx = stSettingsThemesCache.findIndex(t => t?.name === themeName);
        if (idx >= 0) stSettingsThemesCache[idx] = cleanTheme;
        else stSettingsThemesCache.push(cleanTheme);
    }

    const sel = typeof document !== 'undefined' ? document.getElementById('themes') : null;
    if (sel instanceof HTMLSelectElement && !isThemeInStDropdown(themeName)) {
        const opt = document.createElement('option');
        opt.value = themeName;
        opt.textContent = themeName;
        sel.appendChild(opt);
    }

    return { themeName, theme: cleanTheme, warnings };
}

/**
 * Обновляет CSS уже активной главной темы на месте (не меняя power_user.theme и обои).
 * @param {unknown} rawThemeJson
 * @returns {Promise<boolean>}
 */
export async function refreshActiveThemeCssInPlace(rawThemeJson) {
    collapseCustomCssTextareaBeforeSwitch();
    const { theme: cleanTheme } = sanitizeStThemeObject(rawThemeJson, getActiveStThemeName() || 'Тема');
    try {
        const puMod = await import('/scripts/power-user.js');
        if (puMod.power_user) {
            const curName = puMod.power_user.theme;
            Object.assign(puMod.power_user, cleanTheme);
            puMod.power_user.theme = curName;
        }
        if (typeof puMod.applyPowerUserSettings === 'function') {
            puMod.applyPowerUserSettings();
            return true;
        }
    } catch {
        /* fallback ниже */
    }
    const styleEl = typeof document !== 'undefined' ? document.getElementById('custom-style') : null;
    if (styleEl) {
        styleEl.innerHTML = cleanTheme.custom_css || '';
        return true;
    }
    return false;
}

/**
 * Применяет уже установленную тему как главную — если её свежая версия есть в updatedThemeCache,
 * подхватывает новый CSS мгновенно без перезагрузки страницы.
 * @param {string} stThemeName
 * @returns {Promise<boolean>}
 */
export async function applyStThemeByNameWithCache(stThemeName) {
    if (!stThemeName) return false;
    const cached = updatedThemeCache.get(stThemeName);
    if (!cached) {
        return selectExistingStTheme(stThemeName);
    }
    collapseCustomCssTextareaBeforeSwitch();
    const sel = typeof document !== 'undefined' ? document.getElementById('themes') : null;
    let applied = false;
    try {
        const puMod = await import('/scripts/power-user.js');
        if (puMod.power_user) {
            Object.assign(puMod.power_user, cached);
            puMod.power_user.theme = stThemeName;
        }
        if (typeof puMod.applyPowerUserSettings === 'function') {
            puMod.applyPowerUserSettings();
            applied = true;
        }
    } catch {
        /* fallback ниже */
    }
    if (sel instanceof HTMLSelectElement) {
        if (!isThemeInStDropdown(stThemeName)) {
            const opt = document.createElement('option');
            opt.value = stThemeName;
            opt.textContent = stThemeName;
            sel.appendChild(opt);
        }
        sel.value = stThemeName;
    }
    if (!applied) {
        return selectExistingStTheme(stThemeName);
    }
    const ctx = getStContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }
    return true;
}

/**
 * Возвращает санитизированный объект темы по имени (сначала updatedThemeCache, иначе POST /api/settings/get).
 * @param {string} stThemeName
 * @returns {Promise<Record<string, any>|null>}
 */
export async function fetchStThemeObjectByName(stThemeName) {
    const cleanName = String(stThemeName || '').trim();
    if (!cleanName) return null;
    if (updatedThemeCache.has(cleanName)) {
        return updatedThemeCache.get(cleanName);
    }
    try {
        if (!Array.isArray(stSettingsThemesCache)) {
            const resp = await fetch('/api/settings/get', {
                method: 'POST',
                headers: getStHeaders(),
                body: JSON.stringify({}),
            });
            if (resp.ok) {
                const data = await resp.json();
                if (Array.isArray(data?.themes)) {
                    stSettingsThemesCache = data.themes;
                }
            }
        }
        const found = Array.isArray(stSettingsThemesCache)
            ? stSettingsThemesCache.find(t => t && t.name === cleanName)
            : null;
        if (!found) return null;
        const { theme } = sanitizeStThemeObject(found, cleanName);
        updatedThemeCache.set(cleanName, theme);
        return theme;
    } catch {
        return null;
    }
}

/**
 * Накладывает тему поверх текущей главной темы как обратимый оверлей ТОЛЬКО для открытого чата.
 * НЕ меняет power_user.theme, #themes, #customCSS и НЕ сохраняет settings.json!
 * @param {unknown} rawThemeObj
 * @returns {string} Имя применённой оверлей-темы
 */
export function applyChatThemeOverlay(rawThemeObj) {
    if (typeof document === 'undefined' || !rawThemeObj) return '';
    const { theme: cleanTheme } = sanitizeStThemeObject(rawThemeObj, 'Chat Theme');
    const rootStyle = document.documentElement?.style;
    if (!savedMainRootVars && rootStyle) {
        savedMainRootVars = {};
        for (const v of ST_THEME_ROOT_VARS) {
            savedMainRootVars[v] = rootStyle.getPropertyValue(v);
        }
    }
    applyThemeVarsToRoot(cleanTheme, rootStyle);

    const mainStyle = document.getElementById('custom-style');
    if (mainStyle && 'disabled' in mainStyle) {
        mainStyle.disabled = true;
    }
    let overlayStyle = document.getElementById('sttg-chat-theme-overlay');
    if (!overlayStyle) {
        overlayStyle = document.createElement('style');
        overlayStyle.id = 'sttg-chat-theme-overlay';
        overlayStyle.setAttribute('type', 'text/css');
        document.head.appendChild(overlayStyle);
    }
    overlayStyle.textContent = cleanTheme.custom_css || '';
    activeChatOverlayThemeName = cleanTheme.name;
    return cleanTheme.name;
}

/**
 * Снимает оверлей темы чата и мгновенно возвращает нетронутую главную тему Таверны.
 */
export function clearChatThemeOverlay() {
    if (typeof document === 'undefined') return;
    document.getElementById('sttg-chat-theme-overlay')?.remove();
    const mainStyle = document.getElementById('custom-style');
    if (mainStyle && 'disabled' in mainStyle) {
        mainStyle.disabled = false;
    }
    const rootStyle = document.documentElement?.style;
    if (savedMainRootVars && rootStyle) {
        for (const v of ST_THEME_ROOT_VARS) {
            const prev = savedMainRootVars[v];
            if (prev) rootStyle.setProperty(v, prev);
            else rootStyle.removeProperty(v);
        }
        savedMainRootVars = null;
    }
    activeChatOverlayThemeName = '';
}

/**
 * Возвращает имя текущей оверлей-темы чата или '' если показана главная тема.
 * @returns {string}
 */
export function getActiveChatOverlayThemeName() {
    return activeChatOverlayThemeName;
}

/**
 * Проверяет, есть ли в кэше текущей сессии свежеобновлённая версия темы.
 * @param {string} stThemeName
 * @returns {boolean}
 */
export function hasUpdatedThemeInCache(stThemeName) {
    const clean = String(stThemeName || '').trim();
    return Boolean(clean && updatedThemeCache.has(clean));
}

/**
 * Тихо обновляет скрытую главную тему (#custom-style и savedMainRootVars), пока поверх неё
 * активен пер-чат оверлей, чтобы не сбивать вид открытого чата и вернуть уже свежую главную тему при выходе.
 * @param {unknown} rawThemeJson
 * @returns {Promise<boolean>}
 */
export async function syncUnderlyingMainThemeCssInCache(rawThemeJson) {
    if (typeof document === 'undefined' || !rawThemeJson) return false;
    const { theme: cleanTheme } = sanitizeStThemeObject(rawThemeJson, getActiveStThemeName() || 'Тема');
    const mainStyle = document.getElementById('custom-style');
    if (mainStyle) {
        mainStyle.innerHTML = cleanTheme.custom_css || '';
    }
    if (savedMainRootVars) {
        const fakeStyle = {
            setProperty(name, val) {
                savedMainRootVars[name] = val;
            },
        };
        applyThemeVarsToRoot(cleanTheme, fakeStyle);
    }
    try {
        const puMod = await import('/scripts/power-user.js');
        if (puMod.power_user) {
            const curName = puMod.power_user.theme;
            Object.assign(puMod.power_user, cleanTheme);
            puMod.power_user.theme = curName;
        }
    } catch {
        /* ignore */
    }
    return true;
}

/**
 * Меняет ТОЛЬКО визуальный фон #bg1 для открытого чата, НЕ трогая главные обои Таверны (background_settings).
 * @param {string} bgFileName
 * @returns {boolean}
 */
export function applyChatWallpaperOverlay(bgFileName) {
    const clean = String(bgFileName || '').trim();
    if (!clean || typeof document === 'undefined') return false;
    const bg1 = document.getElementById('bg1');
    if (!bg1) return false;
    bg1.style.backgroundImage = `url("backgrounds/${encodeURIComponent(clean)}")`;
    activeChatOverlayBgName = clean;
    return true;
}

/**
 * Возвращает визуальный фон #bg1 к нетронутым главным обоям Таверны (или родному фону чата ST).
 * @returns {Promise<void>}
 */
export async function clearChatWallpaperOverlay() {
    activeChatOverlayBgName = '';
    if (typeof document === 'undefined') return;
    const bg1 = document.getElementById('bg1');
    if (!bg1) return;
    const ctx = getStContext();
    const lockedUrl = ctx?.chatMetadata?.custom_background || '';
    if (lockedUrl) {
        bg1.style.backgroundImage = lockedUrl;
        return;
    }
    try {
        const bgMod = await import('/scripts/backgrounds.js');
        if (bgMod.background_settings?.url) {
            bg1.style.backgroundImage = bgMod.background_settings.url;
        }
    } catch {
        /* ignore */
    }
}
