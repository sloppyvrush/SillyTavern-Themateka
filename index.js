// SillyTavern-Themateka — Тематека · Themateka (Витрина и картотека тем для SillyTavern).
// Безопасная архитектура: 0 eval, 0 стороннего JS из тем, строгий escapeHtml и белые списки URL/цветов.

import { escapeHtml, normalizeCatalog, sanitizeUrl, sanitizeStThemeObject } from './src/security.js';
import { decorateSketchShell } from './src/sketch-ui.js';
import { icoDesktopSvg, icoMobileSvg, icoSketchCloseSvg, icoSearchSpiralSvg } from './src/ui-icons.js';
import {
    CATALOG_PRESET_URLS,
    SLOPPY_HELPER_BOT_URL,
    STYLE_LABELS,
    detectCatalogUrlPreset,
    compareVersions,
    createDefaultFilters,
    resolveCatalogCategories,
    deriveCreatorAuthorFields,
    renderCreatorChannelLinkHtml,
    filterAndSortThemes,
    groupThemesIntoCards,
    buildCreatorThemePack,
    renderThemeCardHtml,
    renderFullShowcaseHtml,
    applyThemeStats,
    getThemeMedia,
    getThemeWallpapers,
    PREVIEW_KIND_LABELS,
} from './src/catalog-core.js';
import {
    getStContext,
    getLocalStThemeNames,
    getActiveStThemeName,
    getCurrentChatInfo,
    getCurrentChatKey,
    getCurrentStBackgroundName,
    listStBackgroundDetails,
    isThemeInStDropdown,
    selectExistingStTheme,
    installAndApplyStTheme,
    saveStThemeWithoutApplying,
    refreshActiveThemeCssInPlace,
    applyStThemeByNameWithCache,
    fetchStThemeObjectByName,
    applyChatThemeOverlay,
    clearChatThemeOverlay,
    getActiveChatOverlayThemeName,
    hasUpdatedThemeInCache,
    syncUnderlyingMainThemeCssInCache,
    applyChatWallpaperOverlay,
    clearChatWallpaperOverlay,
    fetchExistingStBackgrounds,
    ensureWallpaperUploaded,
    uploadWallpaperBlobToSt,
    applyStBackgroundByName,
    snapshotCurrentStTheme,
} from './src/st-bridge.js';
import {
    listLocalThemes,
    saveLocalTheme,
    deleteLocalTheme,
    extractThemeFilesFromZip,
    dataUrlToBlob,
    buildLocalThemeId,
} from './src/local-themes.js';
import {
    initSlopiThemeFeatures,
    syncSlopiThemeFeatures,
    playDeclarativeThemeSplash,
} from './src/slopi-features.js';

const SETTINGS_KEY = 'themeGallery';
const LOCAL_SITE_DIR = new URL('./site/', import.meta.url).pathname;
const LOCAL_CATALOG_URL = new URL('./site/catalog.json', import.meta.url).pathname;
const STYLE_CSS_URL = new URL('./style.css', import.meta.url).href;
const FONTS_CSS_URL = new URL('./site/fonts/fonts.css', import.meta.url).href;
const NIGHT_FONTS_CSS_URL = new URL('./site/fonts/night.css', import.meta.url).href;

function defaultSettings() {
    return {
        skin: 'sketch', // 'sketch' | 'bloom' (старое 'dark' превращается в 'sketch')
        // Умная цепочка по умолчанию: 1) GitHub Raw (мгновенно после пуша бота) -> 2) GitHub Pages -> 3) локальный site/catalog.json
        primaryCatalogUrl: CATALOG_PRESET_URLS.githubRaw,
        fallbackCatalogUrl: CATALOG_PRESET_URLS.githubPages,
        notifyMode: 'off', // уведомления о новинках убраны: о новых темах говорит бейдж «Новинки»
        autoUpdateThemes: true,
        animations: true,
        applySound: true,
        statsEnabled: true,
        seenThemeIds: [],
        subscribedAuthors: ['slopi'],
        installedThemes: {}, // themeId -> { version, stThemeName, installedAt }
        pairedWallpapersMap: {}, // stThemeName -> { enabled?, desktopName, mobileName, themeId?, themeTitle? }
        wallpaperMetaMap: {}, // filename -> { device: 'desktop' | 'mobile' | 'any', sourceTitle?: string }
        chatThemeBindings: {}, // chatKey or charKey -> { stThemeName, themeId, label, withWallpapers, wallpaperDesktop, wallpaperMobile, boundAt }
        defaultThemeBeforeChatBind: null,
        installWallpapersByDefault: true,
    };
}

function defaultLocalDraft() {
    return {
        editingId: '',
        title: '',
        stTheme: null,
        fileLabel: '',
        colors: ['dark'],
        accentHex: '#f2a7bd',
        designStyle: 'detailed',
        animated: false,
        platform: 'both',
        previewDataUrl: '',
        sketchIconId: 'moon',
        wallpaperDesktopDataUrl: '',
        wallpaperMobileDataUrl: '',
    };
}

let catalogData = null;
let statsBusy = false;
let isOpen = false;
let busyInstalling = false;
let stateHydrated = false;
let lastChimeAt = 0;
let searchDebounceTimer = null;
let chatSwitchInFlight = false;
let lastBoundChatActive = false;
let viewedCatalogInOpenSession = false;
let lastCatalogLoadedAt = 0;
let autoUpdatePromise = null;
let shadowHostEl = null;
let shadowRootEl = null;
let shadowWallEl = null;
let shadowStylesReadyPromise = null;

const uiState = {
    mode: 'st',
    skin: 'sketch',
    activeTab: 'showcase', // 'showcase' | 'whatsnew' | 'authors' | 'installed' | 'wallpapers'
    sourcePanelOpen: false,
    chatPanelOpen: false,
    mobileFiltersOpen: false,
    chatBindScope: 'chat', // 'chat' | 'character'
    chatBindThemeName: '',
    chatBindWithWp: true,
    detailThemeId: '',
    detailFrame: 'desktop',
    detailTab: 'previews', // 'previews' | 'splash'
    detailMediaIndex: -1,
    installWallpapers: true,
    filters: createDefaultFilters(),
    selectedVariantBySeries: {},
    globalPreviewFrame: 'desktop',
    cardFrameMap: {},
    activeStThemeName: '',
    activeStBackgroundName: '',
    stThemeNamesList: [],
    activeChatKey: '',
    chatInfo: { isOpenChat: false, chatKey: '', characterKey: '', characterName: '', chatLabel: '' },
    chatBindings: {},
    pairedWallpapersMap: {},
    wallpaperMetaMap: {},
    localThemes: [],
    localFormOpen: false,
    localDraft: defaultLocalDraft(),
    wallpaperDeviceFilter: 'all',
    stBackgroundsList: [],
    stBackgroundsSet: new Set(),
    installedMap: {},
    seenIds: new Set(),
    subscribedAuthors: new Set(['slopi']),
    settings: defaultSettings(),
    statusBanner: null,
    submitDraft: {
        title: '',
        description: '',
        authorName: '',
        authorHandle: '',
        authorUrl: '',
        styles: ['art'],
        suggestedCategory: '',
        colors: ['dark'],
        palette: ['#181b23', '#2a3040', '#eb5e91', '#4d6f53', '#f3eee5'],
        animated: false,
        minimalism: false,
        stTheme: null,
        stThemeLoadedLabel: 'Файл ещё не выбран',
        previewDesktopDataUrl: '',
        previewMobileDataUrl: '',
        wallpaperDesktop: null,
        wallpaperMobile: null,
    },
};

/**
 * Гарантирует наличие объекта настроек в ctx.extensionSettings[SETTINGS_KEY] и возвращает его,
 * НЕ перезаписывая живой uiState!
 */
function ensureSettingsObject() {
    const ctx = getStContext();
    if (!ctx || !ctx.extensionSettings) return uiState.settings;
    if (!ctx.extensionSettings[SETTINGS_KEY] || typeof ctx.extensionSettings[SETTINGS_KEY] !== 'object') {
        ctx.extensionSettings[SETTINGS_KEY] = defaultSettings();
    } else {
        ctx.extensionSettings[SETTINGS_KEY] = Object.assign(defaultSettings(), ctx.extensionSettings[SETTINGS_KEY]);
    }
    uiState.settings = ctx.extensionSettings[SETTINGS_KEY];
    return uiState.settings;
}

/**
 * Однократно гидрирует uiState из сохранённых настроек SillyTavern при старте расширения.
 */
function hydrateStateFromSettings() {
    const s = ensureSettingsObject();
    uiState.skin = s.skin === 'bloom' ? 'bloom' : 'sketch';
    uiState.installWallpapers = s.installWallpapersByDefault !== false;
    uiState.seenIds = new Set(Array.isArray(s.seenThemeIds) ? s.seenThemeIds : []);
    uiState.subscribedAuthors = new Set(Array.isArray(s.subscribedAuthors) ? s.subscribedAuthors : ['slopi']);
    const rawInstalled = s.installedThemes && typeof s.installedThemes === 'object' ? s.installedThemes : {};
    const normInstalled = {};
    for (const [k, entry] of Object.entries(rawInstalled)) {
        if (!entry || typeof entry !== 'object') continue;
        const stName = typeof entry.stThemeName === 'string'
            ? entry.stThemeName
            : (typeof entry.stThemeName?.themeName === 'string' ? entry.stThemeName.themeName : '');
        normInstalled[k] = Object.assign({}, entry, { stThemeName: stName });
    }
    uiState.installedMap = normInstalled;
    uiState.chatBindings = s.chatThemeBindings && typeof s.chatThemeBindings === 'object' ? Object.assign({}, s.chatThemeBindings) : {};
    uiState.pairedWallpapersMap = s.pairedWallpapersMap && typeof s.pairedWallpapersMap === 'object' ? s.pairedWallpapersMap : {};
    uiState.wallpaperMetaMap = s.wallpaperMetaMap && typeof s.wallpaperMetaMap === 'object' ? s.wallpaperMetaMap : {};
    uiState.chatInfo = getCurrentChatInfo();
    uiState.activeChatKey = uiState.chatInfo.chatKey;
    stateHydrated = true;
    return s;
}

function saveSettings() {
    const s = ensureSettingsObject();
    s.skin = uiState.skin;
    s.installWallpapersByDefault = uiState.installWallpapers;
    s.seenThemeIds = Array.from(uiState.seenIds);
    s.subscribedAuthors = Array.from(uiState.subscribedAuthors);
    s.installedThemes = Object.assign({}, uiState.installedMap);
    s.chatThemeBindings = Object.assign({}, uiState.chatBindings);
    s.pairedWallpapersMap = uiState.pairedWallpapersMap;
    s.wallpaperMetaMap = uiState.wallpaperMetaMap;
    const ctx = getStContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }
    syncExtensionSettingsPanel();
}

let statusHideTimer = null;

function ensureGlobalFontFaces() {
    if (typeof document === 'undefined' || !document.head) return;
    if (!document.getElementById('sttgFontsHeadLink')) {
        const link = document.createElement('link');
        link.id = 'sttgFontsHeadLink';
        link.rel = 'stylesheet';
        link.href = FONTS_CSS_URL;
        document.head.appendChild(link);
    }
    if (!document.getElementById('sttgNightFontsHeadLink')) {
        const link = document.createElement('link');
        link.id = 'sttgNightFontsHeadLink';
        link.rel = 'stylesheet';
        link.href = NIGHT_FONTS_CSS_URL;
        document.head.appendChild(link);
    }
}

const SKETCH_DEFS_HTML = `<svg width="0" height="0" focusable="false"><defs>
    <radialGradient id="ddGlow">
        <stop offset="0" stop-color="#e9f3ff" stop-opacity="0.95"/>
        <stop offset="0.25" stop-color="#b8d4ea" stop-opacity="0.55"/>
        <stop offset="0.6" stop-color="#f2a7bd" stop-opacity="0.16"/>
        <stop offset="1" stop-color="#f2a7bd" stop-opacity="0"/>
    </radialGradient>
</defs></svg>`;

function syncShadowHostInlineStyle(host, open = false) {
    if (!host || !host.style) return;
    host.style.cssText = open
        ? 'all:initial!important;display:block!important;position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;transform:none!important;zoom:1!important;pointer-events:auto!important;z-index:2147483000!important;color-scheme:dark!important;'
        : 'all:initial!important;display:none!important;position:fixed!important;inset:0!important;width:0!important;height:0!important;pointer-events:none!important;z-index:2147483000!important;';
}

function ensureSketchDefsInWall(shadow, wall) {
    if (!shadow || !wall) return null;
    let defs = shadow.getElementById('sttgSketchDefs');
    if (!defs) {
        defs = document.createElement('div');
        defs.id = 'sttgSketchDefs';
        defs.setAttribute('aria-hidden', 'true');
        defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
        defs.innerHTML = SKETCH_DEFS_HTML;
    }
    if (defs.parentElement !== wall) {
        wall.appendChild(defs);
    }
    return defs;
}

function ensureShadowModalRoot() {
    if (shadowHostEl && shadowRootEl && shadowWallEl && shadowHostEl.isConnected && shadowWallEl.isConnected) {
        syncShadowHostInlineStyle(shadowHostEl, isOpen);
        ensureSketchDefsInWall(shadowRootEl, shadowWallEl);
        return { host: shadowHostEl, shadow: shadowRootEl, wall: shadowWallEl };
    }
    let host = document.getElementById('sttgShadowHost');
    if (!host) {
        host = document.createElement('div');
        host.id = 'sttgShadowHost';
        document.body.appendChild(host);
    }
    syncShadowHostInlineStyle(host, isOpen);
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    let baseStyle = shadow.getElementById('sttgShadowHostStyle');
    if (!baseStyle) {
        baseStyle = document.createElement('style');
        baseStyle.id = 'sttgShadowHostStyle';
        shadow.appendChild(baseStyle);
    }
    baseStyle.textContent =
        ":host{all:initial!important;display:none!important;position:fixed!important;inset:0!important;width:0!important;height:0!important;pointer-events:none!important;z-index:2147483000!important;color-scheme:dark!important}:host(.is-open){display:block!important;width:100vw!important;height:100dvh!important;transform:none!important;zoom:1!important;pointer-events:auto!important}.sttg-shadow-wall{pointer-events:none!important}:host(.is-open) .sttg-shadow-wall{pointer-events:auto!important}";
    if (!shadow.querySelector('link[data-sttg-shadow-fonts="1"]')) {
        const fontsLink = document.createElement('link');
        fontsLink.rel = 'stylesheet';
        fontsLink.href = FONTS_CSS_URL;
        fontsLink.setAttribute('data-sttg-shadow-fonts', '1');
        shadow.appendChild(fontsLink);
    }
    if (!shadow.querySelector('link[data-sttg-shadow-night="1"]')) {
        const nightLink = document.createElement('link');
        nightLink.rel = 'stylesheet';
        nightLink.href = NIGHT_FONTS_CSS_URL;
        nightLink.setAttribute('data-sttg-shadow-night', '1');
        shadow.appendChild(nightLink);
    }
    let styleLink = shadow.querySelector('link[data-sttg-shadow-style="1"]');
    if (!styleLink) {
        styleLink = document.createElement('link');
        styleLink.rel = 'stylesheet';
        styleLink.href = STYLE_CSS_URL;
        styleLink.setAttribute('data-sttg-shadow-style', '1');
        shadowStylesReadyPromise = new Promise(resolve => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(finish, 400);
            styleLink.addEventListener('load', finish, { once: true });
            styleLink.addEventListener('error', finish, { once: true });
        });
        shadow.appendChild(styleLink);
    } else if (!shadowStylesReadyPromise) {
        shadowStylesReadyPromise = Promise.resolve();
    }
    let wall = shadow.getElementById('sttgShadowWall');
    if (!wall) {
        wall = document.createElement('div');
        wall.id = 'sttgShadowWall';
        wall.className = 'sttg-shadow-wall';
        shadow.appendChild(wall);
    }
    const existingBackdrop = shadow.getElementById('sttgModalBackdrop');
    if (existingBackdrop && existingBackdrop.parentElement !== wall) {
        wall.appendChild(existingBackdrop);
    }
    const existingLightbox = shadow.getElementById('sttgLightbox');
    if (existingLightbox && existingLightbox.parentElement !== wall) {
        wall.appendChild(existingLightbox);
    }
    ensureSketchDefsInWall(shadow, wall);
    shadowHostEl = host;
    shadowRootEl = shadow;
    shadowWallEl = wall;
    return { host, shadow, wall };
}

function getModalRoot() {
    return ensureShadowModalRoot().shadow;
}

function getModalWall() {
    return ensureShadowModalRoot().wall;
}

function paintStatusBannerInPlace() {
    const main = getModalRoot().querySelector('#sttgModalBackdrop .sttg-main-sheet');
    if (!main) return;
    let toast = main.querySelector(':scope > .sttg-status-toast');
    const b = uiState.statusBanner;
    if (!b || !b.text) {
        if (toast) toast.remove();
        return;
    }
    const kind = ['info', 'success', 'error'].includes(b.kind) ? b.kind : 'info';
    if (!toast) {
        toast = document.createElement('div');
        main.prepend(toast);
    }
    toast.className = `sttg-status-toast sttg-status-${kind}`;
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.textContent = b.text;
}

function setStatus(text, kind = 'info', autoHideMs = 4500) {
    if (statusHideTimer) {
        clearTimeout(statusHideTimer);
        statusHideTimer = null;
    }
    uiState.statusBanner = text ? { text, kind } : null;
    paintStatusBannerInPlace();
    if (text && autoHideMs > 0) {
        statusHideTimer = setTimeout(() => {
            statusHideTimer = null;
            if (uiState.statusBanner && uiState.statusBanner.text === text) {
                uiState.statusBanner = null;
                paintStatusBannerInPlace();
            }
        }, autoHideMs);
    }
}

/**
 * Синхронизирует карту установленных тем с реальным списком #themes в SillyTavern (один проход по DOM).
 */
function syncDetectedLocalStThemes() {
    const localNames = getLocalStThemeNames();
    const localSet = new Set(localNames);
    uiState.stThemeNamesList = localNames;
    uiState.activeStThemeName = getActiveStThemeName();
    uiState.chatInfo = getCurrentChatInfo();
    uiState.activeChatKey = uiState.chatInfo.chatKey;
    if (!catalogData || !Array.isArray(catalogData.themes)) return;

    const s = ensureSettingsObject();
    if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') {
        s.pairedWallpapersMap = {};
    }
    uiState.pairedWallpapersMap = s.pairedWallpapersMap;

    let changed = false;
    for (const t of catalogData.themes) {
        if (localSet.has(t.stThemeName)) {
            if (!uiState.installedMap[t.id]) {
                uiState.installedMap[t.id] = {
                    version: t.version,
                    stThemeName: t.stThemeName,
                    installedAt: 'local',
                };
                changed = true;
            }
            if (t.capabilities?.pairedWallpapers?.enabled && !s.pairedWallpapersMap[t.stThemeName]) {
                s.pairedWallpapersMap[t.stThemeName] = {
                    enabled: true,
                    desktopName: t.capabilities.pairedWallpapers.desktopName,
                    mobileName: t.capabilities.pairedWallpapers.mobileName,
                    themeId: t.id,
                    themeTitle: t.title,
                };
                changed = true;
            }
        } else if (localNames.length > 0 && uiState.installedMap[t.id]) {
            delete uiState.installedMap[t.id];
            changed = true;
        }
    }
    if (changed) {
        s.installedThemes = Object.assign({}, uiState.installedMap);
    }
}

async function refreshDownloadedBackgroundsList() {
    const list = await listStBackgroundDetails();
    uiState.stBackgroundsList = list;
    uiState.stBackgroundsSet = new Set(list);
    uiState.activeStBackgroundName = await getCurrentStBackgroundName();
    return list;
}

function applyCatalogPresetToSettings(preset) {
    const s = ensureSettingsObject();
    if (preset === 'github_raw') {
        s.primaryCatalogUrl = CATALOG_PRESET_URLS.githubRaw;
        s.fallbackCatalogUrl = CATALOG_PRESET_URLS.githubPages;
    } else if (preset === 'github_pages') {
        s.primaryCatalogUrl = CATALOG_PRESET_URLS.githubPages;
        s.fallbackCatalogUrl = CATALOG_PRESET_URLS.githubRaw;
    } else if (preset === 'local') {
        s.primaryCatalogUrl = '';
        s.fallbackCatalogUrl = '';
    }
    return s;
}

/**
 * Загружает catalog.json (сначала основной URL пользователя -> резервный URL -> встроенный локальный каталог site/catalog.json).
 */
async function loadCatalog(showToastOnManual = false) {
    const s = ensureSettingsObject();
    const candidates = [];

    const primary = sanitizeUrl(s.primaryCatalogUrl || '', { allowLocalHttp: true });
    if (primary) {
        candidates.push(primary);
    }

    const fallback = sanitizeUrl(s.fallbackCatalogUrl || '', { allowLocalHttp: true });
    if (fallback && !candidates.includes(fallback)) {
        candidates.push(fallback);
    }

    // Если среди кандидатов есть GitHub Raw или GitHub Pages — страхуем обоими зеркалами перед локальным фолбэком
    if (primary === CATALOG_PRESET_URLS.githubRaw && !candidates.includes(CATALOG_PRESET_URLS.githubPages)) {
        candidates.push(CATALOG_PRESET_URLS.githubPages);
    }
    if (primary === CATALOG_PRESET_URLS.githubPages) {
        if (!candidates.includes(CATALOG_PRESET_URLS.githubPagesSite)) candidates.push(CATALOG_PRESET_URLS.githubPagesSite);
        if (!candidates.includes(CATALOG_PRESET_URLS.githubRaw)) candidates.push(CATALOG_PRESET_URLS.githubRaw);
    }

    const hadRemoteCandidate = candidates.length > 0;
    if (!candidates.includes(LOCAL_CATALOG_URL)) {
        candidates.push(LOCAL_CATALOG_URL);
    }

    let lastErr = null;
    for (const url of candidates) {
        try {
            const isCrossOrigin =
                /^https?:\/\//i.test(url) &&
                (typeof location === 'undefined' || !url.startsWith(`${location.origin}/`));
            const fetchOpts = {
                cache: 'no-cache',
                referrerPolicy: 'no-referrer',
                ...(isCrossOrigin ? { credentials: 'omit' } : {}),
            };
            if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && /^https?:\/\//i.test(url)) {
                fetchOpts.signal = AbortSignal.timeout(5500);
            }
            const resp = await fetch(url, fetchOpts);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const raw = await resp.json();
            const baseDir = url.includes('/') ? url.slice(0, url.lastIndexOf('/') + 1) : LOCAL_SITE_DIR;
            catalogData = normalizeCatalog(raw, baseDir, { allowLocalHttp: true });
            if (s.statsEnabled !== false && Array.isArray(catalogData?.themes)) {
                for (const t of catalogData.themes) {
                    if (!t.stats) {
                        t.stats = { likes: 0, downloads: 0, liked: false };
                    }
                }
            }
            refreshThemeStats();
            syncDetectedLocalStThemes();
            updateUnreadBadges();
            lastCatalogLoadedAt = Date.now();
            if (showToastOnManual) {
                if (hadRemoteCandidate && url === LOCAL_CATALOG_URL) {
                    setStatus(
                        `Онлайн-каталог ещё не опубликован — автоматически загружен локальный site/catalog.json (${catalogData.themes.length} тем).`,
                        'info',
                        6000
                    );
                } else {
                    setStatus(`Каталог обновлён: доступно ${catalogData.themes.length} тем.`, 'success');
                }
            }
            if (isOpen) renderModal();
            void autoUpdateInstalledCatalogThemes({ showToastIfOpen: isOpen || showToastOnManual });
            return catalogData;
        } catch (err) {
            lastErr = err;
        }
    }

    console.warn('[Тематека] Не удалось загрузить каталог:', lastErr);
    if (showToastOnManual) {
        setStatus('Не удалось загрузить каталог. Проверь URL в настройках источника.', 'error');
    }
    return null;
}

function getUnreadThemes() {
    if (!catalogData || !Array.isArray(catalogData.themes)) return [];
    return catalogData.themes.filter(t => t.isNew && !uiState.seenIds.has(t.id));
}

function markAllCurrentNewThemesAsSeen() {
    if (!catalogData || !Array.isArray(catalogData.themes)) return;
    let added = false;
    for (const t of catalogData.themes) {
        if (t.isNew && !uiState.seenIds.has(t.id)) {
            uiState.seenIds.add(t.id);
            added = true;
        }
    }
    if (added) {
        saveSettings();
        updateUnreadBadges();
    }
}

function updateUnreadBadges() {
    const count = getUnreadThemes().length;
    const badges = document.querySelectorAll('[data-sttg-unread-badge]');
    badges.forEach(badge => {
        if (!(badge instanceof HTMLElement)) return;
        if (count > 0) {
            badge.textContent = `+${count}`;
            badge.hidden = false;
        } else {
            badge.textContent = '';
            badge.hidden = true;
        }
    });
}

function maybeNotifyStartupNewThemes() {
    // Всплывающие уведомления при входе в таверну отключены по просьбе автора:
    // новые темы видны по бейджу на кнопке и во вкладке «Новинки».
    return;
    // eslint-disable-next-line no-unreachable
    const s = ensureSettingsObject();
    if (s.notifyMode === 'off' || !catalogData) return;
    const unread = getUnreadThemes().filter(t => {
        if (s.notifyMode === 'subscribed') {
            return uiState.subscribedAuthors.has(t.author?.id);
        }
        return true;
    });
    if (unread.length === 0) return;

    if (typeof window !== 'undefined' && window.toastr && typeof window.toastr.info === 'function') {
        window.toastr.info(
            `В Тематеке доступно новых тем: ${unread.length}. Нажми, чтобы посмотреть!`,
            '🎨 Тематека · Themateka',
            {
                timeOut: 5500,
                onclick: () => openShowcase('whatsnew'),
            }
        );
    }
}

// ---------------------------------------------------------------------------
// УСТАНОВКА И ПРИМЕНЕНИЕ ТЕМ И ОБОЕВ В SILLYTAVERN
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ЗВУК «ТЕМА ПРИМЕНЕНА»: тихий перезвон, синтезируется на лету (без файлов)
// ---------------------------------------------------------------------------

let chimeCtx = null;

function playApplyChime() {
    const s = ensureSettingsObject();
    if (s.applySound === false) return;
    const nowMs = Date.now();
    if (nowMs - lastChimeAt < 450) return; // анти-дубль, чтобы звук никогда не двоился
    lastChimeAt = nowMs;
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        chimeCtx = chimeCtx || new AC();
        const ctx = chimeCtx;
        if (ctx.state === 'suspended') void ctx.resume();
        const t0 = ctx.currentTime + 0.015;
        const master = ctx.createGain();
        master.gain.value = 0.14;
        master.connect(ctx.destination);
        // Мягкий, тёплый аккорд шкатулки/калимбы (без эха и расстроенных дублей)
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((f, i) => {
            const t = t0 + i * 0.075;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(f, t);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(i === 2 ? 0.55 : 0.42, t + 0.012);
            g.gain.exponentialRampToValueAtTime(0.0001, t + (i === 2 ? 0.72 : 0.45));
            osc.connect(g);
            g.connect(master);
            osc.start(t);
            osc.stop(t + 0.75);
        });
    } catch {
        /* звук — не обязательная часть */
    }
}

// ---------------------------------------------------------------------------
// ПРЕВЬЮ НА ВЕСЬ ЭКРАН (клик по картинке в карточке и в подробностях)
// ---------------------------------------------------------------------------

let lightboxState = null;

function closeImageLightbox(immediate = false) {
    document.removeEventListener('keydown', onLightboxKey, true);
    lightboxState = null;
    const lb = getModalRoot().getElementById('sttgLightbox');
    if (!lb) return;
    lb.classList.remove('is-on');
    if (immediate) lb.remove();
    else setTimeout(() => lb.remove(), 220);
}

function onLightboxKey(e) {
    if (!lightboxState) return;
    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeImageLightbox();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (lightboxState.items.length > 1) {
            const delta = e.key === 'ArrowLeft' ? -1 : 1;
            lightboxState.idx = (lightboxState.idx + delta + lightboxState.items.length) % lightboxState.items.length;
            paintLightbox();
        }
    } else if (e.key.toLowerCase() === 'm' || e.key.toLowerCase() === 'ь') {
        e.preventDefault();
        e.stopPropagation();
        const curKind = lightboxState.items[lightboxState.idx]?.kind;
        const want = curKind === 'mobile' ? 'desktop' : 'mobile';
        const nextIdx = lightboxState.items.findIndex(p => (want === 'mobile' ? p.kind === 'mobile' : p.kind !== 'mobile'));
        if (nextIdx >= 0 && nextIdx !== lightboxState.idx) {
            lightboxState.idx = nextIdx;
            paintLightbox();
        }
    }
}

function paintLightbox() {
    const lb = getModalRoot().getElementById('sttgLightbox');
    if (!lb || !lightboxState) return;
    const { theme, items, idx } = lightboxState;
    const item = items[idx];
    const frame = item?.kind === 'mobile' ? 'mobile' : 'desktop';
    const img = lb.querySelector('.sttg-lb-img');
    img.classList.remove('is-zoomed');
    img.style.transformOrigin = '';
    img.referrerPolicy = 'no-referrer';
    img.src = sanitizeUrl(item?.src || '', { allowLocalHttp: true });
    img.alt = theme.title;
    const kindLbl = item ? PREVIEW_KIND_LABELS[item.kind] || '' : '';
    const countSuffix = items.length > 1 ? ` · ${idx + 1} / ${items.length}${kindLbl ? ` (${kindLbl})` : ''}` : '';
    lb.querySelector('.sttg-lb-title').textContent = `${theme.title}${countSuffix}`;
    lb.classList.toggle('is-mobile', frame === 'mobile');
    const hasDesktop = items.some(p => p.kind !== 'mobile');
    const hasMobile = items.some(p => p.kind === 'mobile');
    lb.querySelectorAll('[data-lb-frame]').forEach(b => {
        const bf = b.getAttribute('data-lb-frame');
        const on = bf === frame;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.hidden = !(hasDesktop && hasMobile);
    });
}

function openImageLightbox(themeId, frame = 'desktop', preferredSrc = '') {
    const theme = catalogData?.themes.find(t => t.id === themeId);
    if (!theme) return;
    const media = getThemeMedia(theme);
    const items = media.all.filter(p => p.type === 'image');
    if (!items.length) return;
    let idx = preferredSrc ? items.findIndex(p => p.src === preferredSrc) : -1;
    if (idx < 0) {
        idx = frame === 'mobile' ? items.findIndex(p => p.kind === 'mobile') : items.findIndex(p => p.kind !== 'mobile');
    }
    if (idx < 0) idx = 0;
    lightboxState = { theme, items, idx };
    const modalRoot = getModalRoot();
    modalRoot.getElementById('sttgLightbox')?.remove();
    const lb = document.createElement('div');
    lb.id = 'sttgLightbox';
    lb.className = 'sttg-lightbox';
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.setAttribute('aria-label', 'Превью на весь экран');
    lb.innerHTML = `
        <div class="sttg-lb-top">
            <span class="sttg-lb-title"></span>
            <div class="sttg-lb-frames" role="group" aria-label="ПК или телефон">
                <button type="button" class="sttg-lb-btn" data-lb-frame="desktop">${icoDesktopSvg()}<span>ПК</span></button>
                <button type="button" class="sttg-lb-btn" data-lb-frame="mobile">${icoMobileSvg()}<span>Телефон</span></button>
            </div>
            <button type="button" class="sttg-lb-btn sttg-lb-close" data-lb-close aria-label="Закрыть">${icoSketchCloseSvg()}</button>
        </div>
        <div class="sttg-lb-stage" data-lb-close>
            <img class="sttg-lb-img" alt="" draggable="false" referrerpolicy="no-referrer" />
        </div>
        <div class="sttg-lb-hint">клик по картинке — приблизить · Esc — закрыть${items.length > 1 ? ' · ← → — листать превью' : ''}</div>`;
    getModalWall().appendChild(lb);
    paintLightbox();
    const img = lb.querySelector('.sttg-lb-img');
    lb.addEventListener('click', e => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        const fb = t.closest('[data-lb-frame]');
        if (fb) {
            const wantMob = fb.getAttribute('data-lb-frame') === 'mobile';
            const nextIdx = lightboxState.items.findIndex(p => (wantMob ? p.kind === 'mobile' : p.kind !== 'mobile'));
            if (nextIdx >= 0) {
                lightboxState.idx = nextIdx;
                paintLightbox();
            }
            return;
        }
        if (t === img) {
            // приблизить к месту клика / отдалить
            const r = img.getBoundingClientRect();
            img.style.transformOrigin = `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}% ${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`;
            img.classList.toggle('is-zoomed');
            return;
        }
        if (t.closest('[data-lb-close]')) closeImageLightbox();
    });
    img.addEventListener('pointermove', e => {
        if (!img.classList.contains('is-zoomed')) return;
        const r = img.parentElement.getBoundingClientRect();
        img.style.transformOrigin = `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}% ${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`;
    });
    document.addEventListener('keydown', onLightboxKey, true);
    requestAnimationFrame(() => lb.classList.add('is-on'));
}

// ---------------------------------------------------------------------------
// ОБЩИЕ СЧЁТЧИКИ ЛАЙКОВ И СКАЧИВАНИЙ
// GET /api/stats, POST /api/stats/like|download.
// Отправляется только id темы и случайный анонимный clientId — без ника, без IP-логов.
// ---------------------------------------------------------------------------

function getStatsClientId() {
    const s = ensureSettingsObject();
    if (typeof s.statsClientId !== 'string' || !/^[a-z0-9-]{16,64}$/i.test(s.statsClientId)) {
        const rnd = globalThis.crypto?.randomUUID
            ? globalThis.crypto.randomUUID()
            : Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10)).join('-');
        s.statsClientId = rnd;
        saveSettings();
    }
    return s.statsClientId;
}

function statsEndpoint(suffix = '') {
    const s = ensureSettingsObject();
    if (s.statsEnabled === false) return '';
    const base = String(catalogData?.statsApiUrl || '').trim().replace(/\/+$/, '');
    if (!base) return '';
    try {
        const u = new URL(base);
        if (u.protocol !== 'https:' || u.username || u.password) return '';
        return `${u.href.replace(/\/+$/, '')}${suffix}`;
    } catch {
        return '';
    }
}

function statsFetchOptions(extra = {}) {
    const opts = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', ...extra };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        opts.signal = AbortSignal.timeout(5000);
    }
    return opts;
}

async function refreshThemeStats() {
    const url = statsEndpoint();
    if (!url || statsBusy || !catalogData) return;
    statsBusy = true;
    try {
        const resp = await fetch(`${url}?client=${encodeURIComponent(getStatsClientId())}`, statsFetchOptions());
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        if (data && typeof data.themes === 'object') {
            applyThemeStats(catalogData.themes, data.themes, Array.isArray(data.liked) ? data.liked : []);
            if (isOpen) renderModal();
        }
    } catch (err) {
        console.debug('[Тематека] Счётчики недоступны:', err?.message || err);
    } finally {
        statsBusy = false;
    }
}

async function postThemeStat(kind, body) {
    const url = statsEndpoint(`/${kind}`);
    if (!url) return null;
    try {
        const resp = await fetch(url, statsFetchOptions({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, clientId: getStatsClientId() }),
        }));
        if (!resp.ok) return null;
        return await resp.json();
    } catch {
        return null;
    }
}

async function toggleThemeLike(themeId) {
    if (ensureSettingsObject().statsEnabled === false) return;
    const theme = catalogData?.themes.find(t => t.id === themeId);
    if (!theme) return;
    if (!theme.stats) {
        theme.stats = { likes: 0, downloads: 0, liked: false };
    }
    const want = !theme.stats.liked;
    theme.stats.liked = want;
    theme.stats.likes = Math.max(0, theme.stats.likes + (want ? 1 : -1));
    renderModal();
    const res = await postThemeStat('like', { themeId, like: want });
    if (res && Number.isFinite(res.likes)) {
        theme.stats.likes = res.likes;
        theme.stats.liked = Boolean(res.liked);
        renderModal();
    }
}

async function downloadThemeWallpapersOnly(theme) {
    const themeWps = getThemeWallpapers(theme);
    if (!themeWps.length) return { savedDesk: '', savedMob: '', count: 0 };
    const existingBgs = await fetchExistingStBackgrounds();
    const s = ensureSettingsObject();
    if (!s.wallpaperMetaMap || typeof s.wallpaperMetaMap !== 'object') s.wallpaperMetaMap = {};
    if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') s.pairedWallpapersMap = {};

    const results = await Promise.all(
        themeWps.map(async wp => {
            try {
                const uploaded = await ensureWallpaperUploaded(wp.src, wp.filename, existingBgs);
                return { wp, uploaded };
            } catch {
                return { wp, uploaded: '' };
            }
        })
    );

    let savedDesk = '';
    let savedMob = '';
    let firstSaved = '';
    let count = 0;
    for (const { wp, uploaded } of results) {
        if (!uploaded) continue;
        count++;
        existingBgs.add(uploaded);
        uiState.stBackgroundsSet.add(uploaded);
        s.wallpaperMetaMap[uploaded] = {
            device: wp.device || 'desktop',
            sourceTitle: theme.title,
        };
        if (!firstSaved) firstSaved = uploaded;
        if (wp.device === 'desktop' && !savedDesk) savedDesk = uploaded;
        if (wp.device === 'mobile' && !savedMob) savedMob = uploaded;
    }

    if (savedDesk || savedMob || firstSaved) {
        const prevPair = s.pairedWallpapersMap[theme.stThemeName] || {};
        s.pairedWallpapersMap[theme.stThemeName] = {
            enabled: prevPair.enabled !== false,
            desktopName: savedDesk || firstSaved || savedMob,
            mobileName: savedMob || firstSaved || savedDesk,
            themeId: theme.id,
            themeTitle: theme.title,
        };
        uiState.pairedWallpapersMap = s.pairedWallpapersMap;
        uiState.wallpaperMetaMap = s.wallpaperMetaMap;
        await refreshDownloadedBackgroundsList();
    }
    return { savedDesk: savedDesk || firstSaved, savedMob: savedMob || firstSaved, count };
}

async function fetchCatalogThemeJson(theme) {
    if (!theme?.files?.themeJson) {
        throw new Error('У карточки темы не указан файл theme.json.');
    }
    const baseUrl = theme.files.themeJson;
    const verParam = theme.version ? `${baseUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(theme.version)}` : '';
    const fetchUrl = `${baseUrl}${verParam}`;
    const isCrossOriginTheme =
        /^https?:\/\//i.test(fetchUrl) &&
        (typeof location === 'undefined' || !fetchUrl.startsWith(`${location.origin}/`));
    const resp = await fetch(fetchUrl, {
        cache: 'no-cache',
        referrerPolicy: 'no-referrer',
        ...(isCrossOriginTheme ? { credentials: 'omit' } : {}),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} при скачивании JSON темы.`);
    return await resp.json();
}

/**
 * Автоматически и тихо обновляет уже скачанные темы каталога, если для них вышла новая версия.
 * Не переключает чужую активную тему и не меняет обои; обновляет CSS на лету, если тема сейчас активна.
 */
async function autoUpdateInstalledCatalogThemes({ showToastIfOpen = true } = {}) {
    if (autoUpdatePromise) return autoUpdatePromise;
    const s = ensureSettingsObject();
    if (s.autoUpdateThemes === false || !catalogData?.themes?.length || busyInstalling) {
        return 0;
    }
    const localNames = getLocalStThemeNames();
    if (!localNames.length) {
        return 0;
    }

    autoUpdatePromise = (async () => {
        try {
            syncDetectedLocalStThemes();
            const localSet = new Set(getLocalStThemeNames());
            const activeMain = getActiveStThemeName();
            const outdated = catalogData.themes.filter(t => {
                if (!t?.id || !t?.stThemeName || !t?.files?.themeJson) return false;
                const inSt = localSet.has(t.stThemeName) || activeMain === t.stThemeName;
                if (!inSt) return false;
                const inst = uiState.installedMap?.[t.id];
                if (!inst) return false;
                return compareVersions(t.version, inst.version || '0.0.0') > 0;
            });
            if (!outdated.length) return 0;

            const updatedTitles = [];
            for (const theme of outdated) {
                if (ensureSettingsObject().autoUpdateThemes === false) break;
                try {
                    const rawJson = await fetchCatalogThemeJson(theme);
                    const savedResult = await saveStThemeWithoutApplying(rawJson, {
                        fallbackName: theme.stThemeName || theme.title,
                    });
                    const savedName = typeof savedResult === 'string' ? savedResult : (savedResult?.themeName || '');

                    const overlayName = getActiveChatOverlayThemeName();
                    if (overlayName && overlayName === theme.stThemeName) {
                        applyChatThemeOverlay(rawJson);
                    } else if (getActiveStThemeName() === theme.stThemeName) {
                        if (overlayName) {
                            await syncUnderlyingMainThemeCssInCache(rawJson);
                        } else {
                            await refreshActiveThemeCssInPlace(rawJson);
                        }
                    }

                    uiState.installedMap[theme.id] = {
                        version: theme.version,
                        stThemeName: savedName || theme.stThemeName,
                        installedAt: new Date().toISOString(),
                    };
                    updatedTitles.push(theme.title || theme.stThemeName);
                } catch (err) {
                    console.warn(`[Тематека] Не удалось автообновить «${theme.title}»:`, err?.message || err);
                }
            }

            if (updatedTitles.length > 0) {
                saveSettings();
                console.info(`[Тематека] Автоматически обновлено скачанных тем (${updatedTitles.length}): ${updatedTitles.join(', ')}`);
                if (isOpen) {
                    renderModal();
                    if (showToastIfOpen) {
                        setStatus(
                            updatedTitles.length === 1
                                ? `Тема «${updatedTitles[0]}» автоматически обновлена!`
                                : `Автоматически обновлено скачанных тем: ${updatedTitles.length}`,
                            'success'
                        );
                    }
                }
            }
            return updatedTitles.length;
        } finally {
            autoUpdatePromise = null;
        }
    })();

    return autoUpdatePromise;
}

async function resolveThemeObjectForOverlay(themeName, { catalogTheme = null, localTheme = null } = {}) {
    if (localTheme?.stThemeJson) {
        if (!isThemeInStDropdown(themeName)) {
            await saveStThemeWithoutApplying(localTheme.stThemeJson, { fallbackName: localTheme.title || themeName }).catch(() => '');
        }
        return localTheme.stThemeJson;
    }
    const existingObj = await fetchStThemeObjectByName(themeName);
    if (existingObj) return existingObj;
    if (catalogTheme?.files?.themeJson) {
        const rawJson = await fetchCatalogThemeJson(catalogTheme);
        await saveStThemeWithoutApplying(rawJson, { fallbackName: catalogTheme.stThemeName || catalogTheme.title });
        uiState.installedMap[catalogTheme.id] = {
            version: catalogTheme.version,
            stThemeName: catalogTheme.stThemeName,
            installedAt: new Date().toISOString(),
        };
        uiState.seenIds.add(catalogTheme.id);
        updateUnreadBadges();
        postThemeStat('download', { themeId: catalogTheme.id }).then(res => {
            if (res && catalogTheme.stats && Number.isFinite(res.downloads)) {
                catalogTheme.stats.downloads = res.downloads;
            }
        });
        return rawJson;
    }
    return null;
}

async function applyBoundThemeImmediately(themeName, { catalogTheme = null, localTheme = null, withWallpapers = true } = {}) {
    if (!themeName) return { appliedWallpapers: false, savedDesk: '', savedMob: '' };
    const s = ensureSettingsObject();
    lastBoundChatActive = true;

    const prevBusy = busyInstalling;
    busyInstalling = true;
    let appliedWallpapers = false;
    let savedDesk = '';
    let savedMob = '';
    try {
        const themeObj = await resolveThemeObjectForOverlay(themeName, { catalogTheme, localTheme });
        if (!themeObj) {
            throw new Error(`Не удалось загрузить тему «${themeName}» для этого чата.`);
        }
        applyChatThemeOverlay(themeObj, themeName);
        syncSlopiThemeFeatures(themeName);

        if (withWallpapers !== false) {
            const pair = uiState.pairedWallpapersMap?.[themeName] || s.pairedWallpapersMap?.[themeName] || null;
            const isMob = window.matchMedia('(max-width: 768px)').matches;
            const pairBgName = isMob
                ? (pair?.mobileName || pair?.desktopName)
                : (pair?.desktopName || pair?.mobileName);
            if (pairBgName) {
                applyChatWallpaperOverlay(pairBgName);
                savedDesk = pair?.desktopName || '';
                savedMob = pair?.mobileName || '';
                appliedWallpapers = true;
            } else if (catalogTheme) {
                const themeWps = getThemeWallpapers(catalogTheme);
                if (themeWps.length > 0) {
                    const dl = await downloadThemeWallpapersOnly(catalogTheme);
                    savedDesk = dl.savedDesk || '';
                    savedMob = dl.savedMob || '';
                    const bgToApply = isMob ? (savedMob || savedDesk) : (savedDesk || savedMob);
                    if (bgToApply) {
                        applyChatWallpaperOverlay(bgToApply);
                        appliedWallpapers = true;
                    }
                }
            } else if (localTheme && (localTheme.wallpaperDesktopDataUrl || localTheme.wallpaperMobileDataUrl)) {
                const existingBgs = await fetchExistingStBackgrounds();
                if (localTheme.wallpaperDesktopDataUrl) {
                    savedDesk = await uploadWallpaperBlobToSt(dataUrlToBlob(localTheme.wallpaperDesktopDataUrl), `${localTheme.id}-desktop.jpg`, existingBgs);
                }
                if (localTheme.wallpaperMobileDataUrl) {
                    savedMob = await uploadWallpaperBlobToSt(dataUrlToBlob(localTheme.wallpaperMobileDataUrl), `${localTheme.id}-mobile.jpg`, existingBgs);
                }
                const bgToApply = isMob ? (savedMob || savedDesk) : (savedDesk || savedMob);
                if (bgToApply) {
                    if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') s.pairedWallpapersMap = {};
                    s.pairedWallpapersMap[localTheme.stThemeName] = { desktopName: savedDesk || savedMob, mobileName: savedMob || savedDesk };
                    uiState.pairedWallpapersMap = s.pairedWallpapersMap;
                    applyChatWallpaperOverlay(bgToApply);
                    appliedWallpapers = true;
                }
            }
        } else {
            clearChatWallpaperOverlay();
        }
        saveSettings();
    } finally {
        busyInstalling = prevBusy;
    }
    return { appliedWallpapers, savedDesk, savedMob };
}

async function handleUpdateThemeOnly(themeId) {
    if (busyInstalling || !catalogData) return;
    const theme = catalogData.themes.find(t => t.id === themeId);
    if (!theme) return;

    busyInstalling = true;
    try {
        setStatus(`Обновляю файлы темы «${theme.title}» до v${theme.version}...`, 'info', 0);
        await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
        const rawJson = await fetchCatalogThemeJson(theme);
        const savedResult = await saveStThemeWithoutApplying(rawJson, {
            fallbackName: theme.stThemeName || theme.title,
        });
        const savedName = typeof savedResult === 'string' ? savedResult : (savedResult?.themeName || '');

        uiState.installedMap[theme.id] = {
            version: theme.version,
            stThemeName: savedName || theme.stThemeName,
            installedAt: new Date().toISOString(),
        };
        uiState.seenIds.add(theme.id);
        updateUnreadBadges();

        let refreshedLive = false;
        if (getActiveChatOverlayThemeName() === theme.stThemeName) {
            applyChatThemeOverlay(rawJson, theme.stThemeName);
            refreshedLive = true;
        } else if (getActiveStThemeName() === theme.stThemeName) {
            refreshActiveThemeCssInPlace(rawJson);
            refreshedLive = true;
        }

        saveSettings();
        setStatus(
            refreshedLive
                ? `Тема «${theme.title}» обновлена до v${theme.version} (обновлена на лету).`
                : `Тема «${theme.title}» обновлена до v${theme.version} (текущая тема не менялась).`,
            'success'
        );
    } catch (err) {
        console.error('[Тематека] Ошибка обновления темы:', err);
        setStatus(`Ошибка обновления: ${err?.message || String(err)}`, 'error', 7000);
    } finally {
        busyInstalling = false;
        renderModal();
    }
}

async function handleInstallOrApplyTheme(themeId, forceInstall = false, explicitWithWallpapers = undefined) {
    if (busyInstalling || !catalogData) return;
    const theme = catalogData.themes.find(t => t.id === themeId);
    if (!theme) return;

    busyInstalling = true;
    try {
        clearChatThemeOverlay();
        clearChatWallpaperOverlay();
        const alreadyInSt = isThemeInStDropdown(theme.stThemeName);
        const s = ensureSettingsObject();
        const existingPair = s.pairedWallpapersMap?.[theme.stThemeName];
        const useWallpapers = explicitWithWallpapers !== undefined
            ? Boolean(explicitWithWallpapers)
            : (existingPair ? existingPair.enabled !== false && uiState.installWallpapers !== false : uiState.installWallpapers !== false);

        if (alreadyInSt && !forceInstall) {
            setStatus(`Переключаю на «${theme.title}»...`, 'info', 0);
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
            await applyStThemeByNameWithCache(theme.stThemeName);
        } else {
            setStatus(`Загружаю тему «${theme.title}»...`, 'info', 0);
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
            const rawJson = await fetchCatalogThemeJson(theme);
            await installAndApplyStTheme(rawJson, {
                fallbackName: theme.stThemeName || theme.title,
                forceUpdate: forceInstall,
            });
            postThemeStat('download', { themeId: theme.id }).then(res => {
                if (res && theme.stats && Number.isFinite(res.downloads)) {
                    theme.stats.downloads = res.downloads;
                }
            });
        }

        // Сохраняем запись об установке
        uiState.installedMap[theme.id] = {
            version: theme.version,
            stThemeName: theme.stThemeName,
            installedAt: new Date().toISOString(),
        };
        uiState.seenIds.add(theme.id);
        uiState.activeStThemeName = theme.stThemeName;

        // Установка / переключение обоев (быстрый путь без сети, если уже скачаны)
        const themeWps = getThemeWallpapers(theme);
        if (useWallpapers && (themeWps.length > 0 || existingPair?.desktopName || existingPair?.mobileName)) {
            const isMob = window.matchMedia('(max-width: 768px)').matches;
            const targetPairName = isMob
                ? (existingPair?.mobileName || existingPair?.desktopName)
                : (existingPair?.desktopName || existingPair?.mobileName);

            if (targetPairName && (uiState.stBackgroundsSet.has(targetPairName) || (alreadyInSt && !forceInstall))) {
                await applyStBackgroundByName(targetPairName);
                uiState.activeStBackgroundName = targetPairName;
            } else if (themeWps.length > 0) {
                const { savedDesk, savedMob } = await downloadThemeWallpapersOnly(theme);
                const bgToApply = isMob ? (savedMob || savedDesk) : (savedDesk || savedMob);
                if (bgToApply) {
                    await applyStBackgroundByName(bgToApply);
                    uiState.activeStBackgroundName = bgToApply;
                }
            }
        }

        // Синхронизируем встроенные фичи тем Слоппи (без полноэкранной вспышки-лаги поверх открытой витрины)
        syncSlopiThemeFeatures(theme.stThemeName);

        saveSettings();
        updateUnreadBadges();
        setStatus(
            useWallpapers && themeWps.length > 0
                ? `Тема «${theme.title}» применена с обоями!`
                : `Тема «${theme.title}» применена!`,
            'success'
        );
        playApplyChime();
    } catch (err) {
        console.error('[Тематека] Ошибка применения темы:', err);
        setStatus(`Ошибка: ${err?.message || String(err)}`, 'error', 7000);
    } finally {
        busyInstalling = false;
        renderModal();
    }
}

// ---------------------------------------------------------------------------
// МОДАЛЬНОЕ ОКНО И ОБРАБОТЧИКИ СОБЫТИЙ
// ---------------------------------------------------------------------------

function ensureModalBackdrop() {
    const { shadow: modalRoot, wall } = ensureShadowModalRoot();
    let backdrop = modalRoot.getElementById('sttgModalBackdrop');
    if (backdrop) {
        if (backdrop.parentElement !== wall) {
            wall.appendChild(backdrop);
        }
        return backdrop;
    }

    backdrop = document.createElement('div');
    backdrop.id = 'sttgModalBackdrop';
    backdrop.className = 'sttg-backdrop';
    wall.appendChild(backdrop);

    backdrop.addEventListener('mousedown', e => {
        if (e.target === backdrop) {
            closeShowcase();
        }
    });

    backdrop.addEventListener('click', onModalClick);
    backdrop.addEventListener('input', onModalInput);
    backdrop.addEventListener('change', onModalChange);
    bindDetailMediaSwipe(backdrop);
    bindShowcaseScrollAndCarousels(backdrop);

    return backdrop;
}

function prefersReducedMotion() {
    try {
        return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || uiState.settings?.animations === false);
    } catch {
        return uiState.settings?.animations === false;
    }
}

function prewarmCardMobileImages(cardEl) {
    if (!cardEl) return;
    cardEl.querySelectorAll('.is-mobile-slide img').forEach(img => {
        if (img.loading === 'lazy') img.loading = 'eager';
        if (typeof img.decode === 'function' && !img.complete) {
            img.decode().catch(() => {});
        }
    });
}

function prewarmAllDualCards(root) {
    if (!root) return;
    const run = () => {
        root.querySelectorAll('.sttg-card .sttg-card-carousel').forEach(track => {
            const cardEl = track.closest('.sttg-card');
            if (cardEl) prewarmCardMobileImages(cardEl);
        });
    };
    if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 600 });
    } else {
        setTimeout(run, 120);
    }
}

function syncCardFrameDomState(cardEl, frame) {
    if (!cardEl) return;
    const next = frame === 'mobile' ? 'mobile' : 'desktop';
    const mediaEl = cardEl.querySelector('.sttg-card-media');
    if (mediaEl) {
        mediaEl.classList.toggle('is-mobile-frame', next === 'mobile');
        mediaEl.classList.toggle('is-desktop-frame', next !== 'mobile');
    }
    cardEl.querySelectorAll('.sttg-frame-btn').forEach(btn => {
        const isMatch = (btn.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop') === next;
        btn.classList.toggle('is-on', isMatch);
        btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
    });
}

function scrollCardCarouselToFrame(cardEl, frame, { smooth = false } = {}) {
    if (!cardEl) return;
    const track = cardEl.querySelector('.sttg-card-carousel');
    if (!track) return;
    const next = frame === 'mobile' ? 'mobile' : 'desktop';
    prewarmCardMobileImages(cardEl);
    syncCardFrameDomState(cardEl, next);
    const width = track.clientWidth;
    const targetLeft = next === 'mobile' ? width : 0;
    const useSmooth = Boolean(smooth && !prefersReducedMotion() && width > 0);
    track.dataset.progUntil = String(Date.now() + (useSmooth ? 420 : 80));
    if (useSmooth && typeof track.scrollTo === 'function') {
        track.scrollTo({ left: targetLeft, behavior: 'smooth' });
    } else {
        track.scrollLeft = targetLeft;
    }
}

function syncCarouselScrollPositions(root) {
    if (!root) return;
    const tracks = root.querySelectorAll('.sttg-card-carousel');
    if (!tracks.length) return;
    let needsRetry = false;
    tracks.forEach(track => {
        const mediaEl = track.closest('.sttg-card-media');
        const wantMobile = Boolean(mediaEl?.classList.contains('is-mobile-frame'));
        const w = track.clientWidth;
        if (wantMobile && w === 0) {
            needsRetry = true;
            return;
        }
        track.dataset.progUntil = String(Date.now() + 80);
        track.scrollLeft = wantMobile ? w : 0;
    });
    if (needsRetry && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            root.querySelectorAll('.sttg-card-carousel').forEach(track => {
                const mediaEl = track.closest('.sttg-card-media');
                const wantMobile = Boolean(mediaEl?.classList.contains('is-mobile-frame'));
                track.dataset.progUntil = String(Date.now() + 80);
                track.scrollLeft = wantMobile ? track.clientWidth : 0;
            });
        });
    }
    prewarmAllDualCards(root);
}

function syncFloatingCloseVisibility(backdrop) {
    if (!backdrop) return;
    const shell = backdrop.querySelector('.sttg-shell');
    if (!shell) return;
    const headerClose = shell.querySelector('.sttg-header .sttg-close-modal-btn');
    if (uiState.mode !== 'st' || uiState.detailThemeId || !headerClose) {
        shell.classList.remove('is-head-gone');
        return;
    }
    const shellRect = shell.getBoundingClientRect();
    const closeRect = headerClose.getBoundingClientRect();
    const gone = closeRect.height > 0 && closeRect.bottom <= shellRect.top + 10;
    shell.classList.toggle('is-head-gone', gone);
}

function bindShowcaseScrollAndCarousels(backdrop) {
    let floatRaf = 0;
    const trackRafMap = new WeakMap();

    backdrop.addEventListener(
        'scroll',
        e => {
            const target = e.target;
            if (target instanceof Element && target.classList.contains('sttg-card-carousel')) {
                if (trackRafMap.get(target)) return;
                const rafId = requestAnimationFrame(() => {
                    trackRafMap.delete(target);
                    const w = target.clientWidth;
                    if (w <= 0) return;
                    const frame = target.scrollLeft >= w * 0.5 ? 'mobile' : 'desktop';
                    const cardEl = target.closest('.sttg-card');
                    syncCardFrameDomState(cardEl, frame);
                    if (Date.now() > Number(target.dataset.progUntil || 0)) {
                        const cardKey = target.getAttribute('data-card-carousel') || cardEl?.getAttribute('data-card-key') || '';
                        if (cardKey) uiState.cardFrameMap[cardKey] = frame;
                    }
                });
                trackRafMap.set(target, rafId);
                return;
            }
            if (floatRaf) return;
            floatRaf = requestAnimationFrame(() => {
                floatRaf = 0;
                syncFloatingCloseVisibility(backdrop);
            });
        },
        { capture: true, passive: true }
    );
}

function stepDetailMedia(delta) {
    const detailTheme = catalogData?.themes?.find(t => t.id === uiState.detailThemeId);
    if (!detailTheme) return;
    const list = getThemeMedia(detailTheme).previews;
    if (list.length < 2 || uiState.detailTab === 'splash') return;
    let cur = Number.isInteger(uiState.detailMediaIndex) ? uiState.detailMediaIndex : -1;
    if (cur < 0 || cur >= list.length) {
        cur = uiState.detailFrame === 'mobile' ? Math.max(0, list.findIndex(p => p.kind === 'mobile')) : 0;
    }
    uiState.detailMediaIndex = (cur + delta + list.length) % list.length;
    renderModal();
}

function bindDetailMediaSwipe(backdrop) {
    let start = null;
    backdrop.addEventListener(
        'pointerdown',
        e => {
            const t = e.target;
            if (!(t instanceof Element) || !t.closest('[data-sttg-swipe="detail-media"]')) return;
            if (t.closest('video, .sttg-media-nav')) return;
            start = { x: e.clientX, y: e.clientY, time: Date.now(), moved: false };
        },
        { passive: true }
    );
    backdrop.addEventListener(
        'pointermove',
        e => {
            if (!start) return;
            if (Math.abs(e.clientX - start.x) > 12) start.moved = true;
        },
        { passive: true }
    );
    backdrop.addEventListener(
        'pointerup',
        e => {
            if (!start) return;
            const dx = e.clientX - start.x;
            const dy = e.clientY - start.y;
            const quick = Date.now() - start.time < 700;
            start = null;
            if (quick && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) {
                stepDetailMedia(dx < 0 ? 1 : -1);
            }
        },
        { passive: true }
    );
    backdrop.addEventListener('pointercancel', () => (start = null), { passive: true });
}

function renderModal() {
    const backdrop = ensureModalBackdrop();
    if (!isOpen) return;
    if (catalogData?.themes?.length > 0 && (uiState.activeTab === 'showcase' || uiState.activeTab === 'whatsnew')) {
        viewedCatalogInOpenSession = true;
    }
    syncDetectedLocalStThemes();
    const cat = catalogData || { title: 'Тематека · Themateka', authors: [], themes: [] };
    const scrolls = rememberScroll(backdrop);
    backdrop.innerHTML = renderFullShowcaseHtml(cat, uiState);
    decorateSketchShell(backdrop);
    ensureSketchDefsInWall(getModalRoot(), getModalWall());
    restoreScroll(backdrop, scrolls);
    syncCarouselScrollPositions(backdrop);
    syncFloatingCloseVisibility(backdrop);
}

/**
 * Перерисовка витрины меняет innerHTML целиком, и все прокрутки сбрасывались наверх
 * (переключение ПК/телефон, «Применить», открытие карточки). Запоминаем, где стоял
 * каждый прокручиваемый блок, и возвращаем его на место после перерисовки.
 */
function scrollKey(el, root) {
    if (el === root) return ':root';
    if (el.classList?.contains('sttg-card-carousel')) return '';
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).find(c => c.startsWith('sttg-')) : '';
    return cls ? `.${cls}` : '';
}

function rememberScroll(root) {
    const saved = [];
    const all = [root, ...root.querySelectorAll('*')];
    for (const el of all) {
        if (el.scrollTop > 0 || el.scrollLeft > 0) {
            const key = scrollKey(el, root);
            if (key) saved.push([key, el.scrollTop, el.scrollLeft]);
        }
    }
    return saved;
}

function restoreScroll(root, saved) {
    for (const [key, top, left] of saved) {
        const el = key === ':root' ? root : root.querySelector(key);
        if (!el) continue;
        el.scrollTop = top;
        el.scrollLeft = left;
    }
}

/**
 * Точечно перерисовывает сетку карточек при живом вводе в строку поиска, не сбивая фокус и курсор в #sttgSearchInput!
 */
function renderCardsOnlyOnSearch() {
    const backdrop = getModalRoot().getElementById('sttgModalBackdrop');
    if (!backdrop || !catalogData) return;
    const grid = backdrop.querySelector('.sttg-cards-grid, .sttg-empty-box');
    if (!grid) {
        renderModal();
        return;
    }
    const isWhatsNew = uiState.activeTab === 'whatsnew';
    const { styleLabels } = resolveCatalogCategories(catalogData);
    const filtered = filterAndSortThemes(catalogData.themes, uiState.filters, { onlyNew: isWhatsNew, styleLabels });
    const cards = groupThemesIntoCards(filtered, {
        allCatalogThemes: catalogData.themes,
        expandSeries: uiState.filters.expandSeries,
        activeColor: uiState.filters.color,
        selectedVariantBySeries: uiState.selectedVariantBySeries,
    });

    const wrapper = document.createElement('div');
    wrapper.innerHTML =
        cards.length > 0
            ? `<div class="sttg-cards-grid">${cards.map(c => renderThemeCardHtml(c, uiState, styleLabels)).join('')}</div>`
            : `<div class="sttg-empty-box">
                <div class="sttg-empty-icon">${icoSearchSpiralSvg()}</div>
                <h3>Ничего не нашлось под запрос</h3>
                <p>Попробуй другой запрос или сбрось активные фильтры.</p>
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="reset-filters">Сбросить фильтры</button>
               </div>`;
    if (wrapper.firstElementChild) {
        grid.replaceWith(wrapper.firstElementChild);
    }
    decorateSketchShell(backdrop);
    syncCarouselScrollPositions(backdrop);
}

function updateLiveSubmitPreview() {
    const backdrop = getModalRoot().getElementById('sttgModalBackdrop');
    if (!backdrop) return;
    const draft = uiState.submitDraft;
    const titleEl = backdrop.querySelector('.sttg-submit-preview-col .sttg-card-title');
    const descEl = backdrop.querySelector('.sttg-submit-preview-col .sttg-card-desc');
    const authorGroupEl = backdrop.querySelector('.sttg-submit-preview-col [data-sttg-live-author-group]');
    const tagsEl = backdrop.querySelector('.sttg-submit-preview-col [data-sttg-live-tags]');
    if (titleEl) titleEl.textContent = draft.title || 'Название твоей темы';
    if (descEl) descEl.textContent = draft.description || 'Здесь появится описание твоей темы в витрине.';
    if (authorGroupEl) {
        const derived = deriveCreatorAuthorFields(draft);
        authorGroupEl.innerHTML = `<span class="sttg-author-chip">${escapeHtml(derived.handle)}</span>${renderCreatorChannelLinkHtml(derived.url, derived.channelTitle)}`;
    }
    if (tagsEl) {
        const { styleLabels } = resolveCatalogCategories(catalogData);
        const cleanSuggested = String(draft.suggestedCategory || '').trim().slice(0, 40);
        tagsEl.innerHTML = [
            ...(draft.styles || ['art']).slice(0, 2).map(s => `<span class="sttg-pill-tag">${escapeHtml(styleLabels[s] || STYLE_LABELS[s] || s)}</span>`),
            draft.minimalism && !(draft.styles || []).slice(0, 2).includes('minimalism') ? '<span class="sttg-pill-tag">Минимализм</span>' : '',
            cleanSuggested ? `<span class="sttg-pill-tag sttg-pill-suggested">+ ${escapeHtml(cleanSuggested)}</span>` : '',
        ].join('');
    }
}

async function onModalClick(e) {
    const target = e.target;
    if (!(target instanceof Element)) return;

    const extLink = target.closest('a[data-sttg-external-link], a.sttg-tgk-link');
    if (extLink) {
        e.stopPropagation();
        return;
    }

    if (target.matches('[data-sttg-act="close-detail-backdrop"]')) {
        uiState.detailThemeId = '';
        renderModal();
        return;
    }

    const actEl = target.closest('[data-sttg-act]');
    if (!actEl) return;
    // ссылки и поля внутри кликабельной карточки работают сами по себе и не открывают её
    const nativeEl = target.closest('a[href], input, select, textarea, label');
    if (nativeEl && nativeEl !== actEl && actEl.contains(nativeEl)) return;

    const act = actEl.getAttribute('data-sttg-act');

    if (
        act === 'open-detail' &&
        !actEl.hasAttribute('data-detail-focus') &&
        !actEl.hasAttribute('data-detail-tab') &&
        target.closest('.sttg-series-bar, .sttg-series-dots, .sttg-variants-bar, .sttg-card-actions, .sttg-stats-group, .sttg-stats-inline, .sttg-card-footer')
    ) {
        return;
    }

    switch (act) {
        case 'close-showcase':
            closeShowcase();
            break;

        case 'set-skin': {
            const nextSkin = actEl.getAttribute('data-skin') === 'bloom' ? 'bloom' : 'sketch';
            uiState.skin = nextSkin;
            saveSettings();
            renderModal();
            break;
        }

        case 'toggle-source-panel':
            uiState.sourcePanelOpen = !uiState.sourcePanelOpen;
            if (uiState.sourcePanelOpen) uiState.chatPanelOpen = false;
            renderModal();
            if (uiState.sourcePanelOpen && window.innerWidth <= 820) {
                const shell = getModalRoot()?.querySelector?.('.sttg-shell');
                if (shell) shell.scrollTop = 0;
            }
            break;

        case 'toggle-mobile-filters':
            uiState.mobileFiltersOpen = !uiState.mobileFiltersOpen;
            renderModal();
            return;

        case 'toggle-anim-setting': {
            const s = ensureSettingsObject();
            s.animations = s.animations === false;
            saveSettings();
            syncExtensionSettingsPanel();
            renderModal();
            break;
        }

        case 'toggle-sound-setting': {
            const s = ensureSettingsObject();
            s.applySound = s.applySound === false;
            saveSettings();
            syncExtensionSettingsPanel();
            renderModal();
            if (s.applySound) playApplyChime();
            break;
        }

        case 'test-sound':
            playApplyChime();
            break;

        case 'toggle-wallpapers-default':
            uiState.installWallpapers = !uiState.installWallpapers;
            saveSettings();
            renderModal();
            break;

        case 'toggle-stats-setting': {
            const s = ensureSettingsObject();
            s.statsEnabled = s.statsEnabled === false;
            if (!s.statsEnabled && catalogData?.themes) {
                for (const t of catalogData.themes) delete t.stats;
                if (uiState.filters.sortBy === 'popular' || uiState.filters.sortBy === 'loved') {
                    uiState.filters.sortBy = 'newest';
                }
            }
            saveSettings();
            syncExtensionSettingsPanel();
            if (s.statsEnabled) void refreshThemeStats();
            renderModal();
            break;
        }

        case 'zoom-image':
            openImageLightbox(
                actEl.getAttribute('data-theme-id') || '',
                actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop',
                actEl.getAttribute('data-media-src') || ''
            );
            break;

        case 'apply-url-preset': {
            const preset = actEl.getAttribute('data-preset') || 'local';
            applyCatalogPresetToSettings(preset);
            saveSettings();
            await loadCatalog(true);
            renderModal();
            break;
        }

        case 'reload-catalog': {
            const modalRoot = getModalRoot();
            const pInput = modalRoot.getElementById('sttgPrimaryUrl');
            const fInput = modalRoot.getElementById('sttgFallbackUrl');
            if (pInput instanceof HTMLInputElement || fInput instanceof HTMLInputElement) {
                const s = ensureSettingsObject();
                if (pInput instanceof HTMLInputElement) s.primaryCatalogUrl = sanitizeUrl(pInput.value, { allowLocalHttp: true });
                if (fInput instanceof HTMLInputElement) s.fallbackCatalogUrl = sanitizeUrl(fInput.value, { allowLocalHttp: true });
                saveSettings();
            }
            await loadCatalog(true);
            break;
        }

        case 'switch-tab': {
            const nextTab = actEl.getAttribute('data-tab') || 'showcase';
            if (uiState.activeTab === 'whatsnew' && nextTab !== 'whatsnew') {
                markAllCurrentNewThemesAsSeen();
            }
            uiState.activeTab = nextTab;
            uiState.localFormOpen = false;
            uiState.detailThemeId = '';
            uiState.chatInfo = getCurrentChatInfo();
            uiState.activeChatKey = uiState.chatInfo.chatKey;
            if (nextTab === 'wallpapers') {
                refreshDownloadedBackgroundsList().then(() => {
                    if (isOpen && uiState.activeTab === 'wallpapers') renderModal();
                });
            }
            renderModal();
            break;
        }

        case 'open-local-modal':
            if (uiState.activeTab === 'installed' && uiState.localFormOpen) {
                uiState.localFormOpen = false;
                renderModal();
                break;
            }
            uiState.detailThemeId = '';
            uiState.chatPanelOpen = false;
            uiState.sourcePanelOpen = false;
            uiState.activeTab = 'installed';
            uiState.localDraft = defaultLocalDraft();
            uiState.localFormOpen = true;
            renderModal();
            break;

        case 'local-grab-active-open': {
            try {
                const { theme } = await snapshotCurrentStTheme();
                uiState.localDraft = {
                    ...defaultLocalDraft(),
                    stTheme: theme,
                    title: theme.name,
                    fileLabel: `✓ Взята из Таверны: ${theme.name}`,
                };
                uiState.localFormOpen = true;
                uiState.activeTab = 'installed';
                renderModal();
            } catch (err) {
                setStatus(`Не удалось считать текущую тему: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'local-grab-active': {
            try {
                const { theme } = await snapshotCurrentStTheme();
                uiState.localDraft.stTheme = theme;
                if (!uiState.localDraft.title) uiState.localDraft.title = theme.name;
                uiState.localDraft.fileLabel = `✓ Взята из Таверны: ${theme.name}`;
                renderModal();
            } catch (err) {
                setStatus(`Не удалось считать текущую тему: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'toggle-chat-panel':
            uiState.chatInfo = getCurrentChatInfo();
            uiState.activeChatKey = uiState.chatInfo.chatKey;
            uiState.chatPanelOpen = !uiState.chatPanelOpen;
            if (uiState.chatPanelOpen) {
                uiState.sourcePanelOpen = false;
                uiState.chatBindScope = 'chat';
                uiState.chatBindThemeName = '';
                const existingBind = uiState.chatInfo.chatKey ? uiState.chatBindings?.[uiState.chatInfo.chatKey] : null;
                uiState.chatBindWithWp = existingBind ? existingBind.withWallpapers !== false : true;
            }
            renderModal();
            if (uiState.chatPanelOpen && window.innerWidth <= 820) {
                const shell = getModalRoot()?.querySelector?.('.sttg-shell');
                if (shell) shell.scrollTop = 0;
            }
            break;

        case 'chat-bind-scope': {
            const sc = actEl.getAttribute('data-scope') === 'character' ? 'character' : 'chat';
            uiState.chatBindScope = sc;
            uiState.chatBindThemeName = '';
            const chatInfo = uiState.chatInfo || getCurrentChatInfo();
            const targetKey = sc === 'character' ? chatInfo.characterKey : chatInfo.chatKey;
            const existingBind = targetKey ? uiState.chatBindings?.[targetKey] : null;
            uiState.chatBindWithWp = existingBind ? existingBind.withWallpapers !== false : true;
            renderModal();
            break;
        }

        case 'chat-bind-save': {
            const chatInfo = getCurrentChatInfo();
            uiState.chatInfo = chatInfo;
            uiState.activeChatKey = chatInfo.chatKey;
            if (!chatInfo.isOpenChat) {
                setStatus('Сначала открой любой чат с ботом.', 'info');
                break;
            }
            const scope = uiState.chatBindScope === 'character' && chatInfo.characterKey ? 'character' : 'chat';
            const targetKey = scope === 'character' ? chatInfo.characterKey : chatInfo.chatKey;
            const currentBinding = targetKey ? uiState.chatBindings[targetKey] : null;
            const themeName = uiState.chatBindThemeName || currentBinding?.stThemeName || uiState.activeStThemeName || getActiveStThemeName();
            if (!themeName) {
                setStatus('Выбери тему для привязки.', 'error');
                break;
            }
            const pair = uiState.pairedWallpapersMap?.[themeName] || {};
            const matchedCatalog = catalogData?.themes?.find(t => t.stThemeName === themeName) || null;
            const matchedLocal = uiState.localThemes?.find(x => (x.stThemeName || x.title) === themeName) || null;
            const matchedWps = matchedCatalog ? getThemeWallpapers(matchedCatalog) : [];
            const withWallpapers = uiState.chatBindWithWp !== false;
            const label = chatInfo.characterName || 'Персонаж';
            uiState.chatBindings[targetKey] = {
                stThemeName: themeName,
                themeId: matchedCatalog?.id || matchedLocal?.id || '',
                label,
                withWallpapers,
                wallpaperDesktop: pair.desktopName || matchedWps.find(w => w.device === 'desktop')?.filename || '',
                wallpaperMobile: pair.mobileName || matchedWps.find(w => w.device === 'mobile')?.filename || '',
                boundAt: new Date().toISOString(),
            };
            saveSettings();

            const themeTitle = matchedCatalog?.title || matchedLocal?.title || themeName;
            try {
                const { appliedWallpapers, savedDesk, savedMob } = await applyBoundThemeImmediately(themeName, {
                    catalogTheme: matchedCatalog,
                    localTheme: matchedLocal,
                    withWallpapers,
                });
                if (savedDesk || savedMob) {
                    uiState.chatBindings[targetKey].wallpaperDesktop = savedDesk || uiState.chatBindings[targetKey].wallpaperDesktop;
                    uiState.chatBindings[targetKey].wallpaperMobile = savedMob || uiState.chatBindings[targetKey].wallpaperMobile;
                    saveSettings();
                }
                playApplyChime();
                setStatus(
                    `Тема «${themeTitle}» закреплена и сразу применена${appliedWallpapers ? ' с обоями' : ''}!`,
                    'success'
                );
            } catch (err) {
                console.error('[Тематека] Ошибка мгновенного применения темы:', err);
                setStatus(`Тема «${themeTitle}» закреплена, но не применилась: ${err?.message || err}`, 'error', 7000);
            }
            renderModal();
            break;
        }

        case 'chat-bind-remove': {
            const key = actEl.getAttribute('data-bind-key') || '';
            if (key && uiState.chatBindings[key]) {
                const name = uiState.chatBindings[key].stThemeName;
                delete uiState.chatBindings[key];
                saveSettings();
                await onStChatChanged();
                setStatus(`Привязка темы «${name}» снята.`, 'info');
                renderModal();
            }
            break;
        }

        case 'mark-all-read': {
            if (catalogData && Array.isArray(catalogData.themes)) {
                catalogData.themes.forEach(t => {
                    if (t.isNew) uiState.seenIds.add(t.id);
                });
            }
            saveSettings();
            updateUnreadBadges();
            renderModal();
            break;
        }

        case 'clear-search':
            uiState.filters.query = '';
            renderModal();
            requestAnimationFrame(() => {
                const inp = getModalRoot().getElementById('sttgSearchInput');
                if (inp instanceof HTMLInputElement) inp.focus();
            });
            break;

        case 'set-color':
            uiState.filters.color = actEl.getAttribute('data-color') || 'all';
            renderModal();
            break;

        case 'set-sort':
            uiState.filters.sortBy = actEl.getAttribute('data-sort') || 'newest';
            renderModal();
            break;

        case 'set-style':
            uiState.filters.style = actEl.getAttribute('data-style') || 'all';
            renderModal();
            break;

        case 'set-anim': {
            const val = actEl.getAttribute('data-anim') || 'all';
            uiState.filters.animMode = uiState.filters.animMode === val ? 'all' : val;
            renderModal();
            break;
        }

        case 'set-design': {
            const val = actEl.getAttribute('data-design') || 'all';
            uiState.filters.designMode = uiState.filters.designMode === val ? 'all' : val;
            renderModal();
            break;
        }

        case 'set-platform': {
            const val = actEl.getAttribute('data-platform') || 'all';
            uiState.filters.platformMode = uiState.filters.platformMode === val ? 'all' : val;
            renderModal();
            break;
        }

        case 'set-wp-filter': {
            const dev = actEl.getAttribute('data-wp-device') || 'all';
            uiState.wallpaperDeviceFilter = ['desktop', 'mobile', 'paired'].includes(dev) ? dev : 'all';
            renderModal();
            break;
        }

        case 'refresh-wallpapers':
            await refreshDownloadedBackgroundsList();
            setStatus(`Библиотека обоев обновлена: ${uiState.stBackgroundsList.length} шт.`, 'info');
            renderModal();
            break;

        case 'apply-local-bg': {
            const wpName = actEl.getAttribute('data-wp-name') || '';
            if (!wpName) break;
            try {
                await applyStBackgroundByName(wpName);
                uiState.activeStBackgroundName = wpName;
                setStatus(`Обои «${wpName}» применены!`, 'success');
                renderModal();
            } catch (err) {
                setStatus(`Ошибка обоев: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'cycle-wp-device': {
            const wpName = actEl.getAttribute('data-wp-name') || '';
            if (!wpName) break;
            const s = ensureSettingsObject();
            if (!s.wallpaperMetaMap || typeof s.wallpaperMetaMap !== 'object') s.wallpaperMetaMap = {};
            const cur = s.wallpaperMetaMap[wpName]?.device || 'desktop';
            const next = cur === 'desktop' ? 'mobile' : cur === 'mobile' ? 'any' : 'desktop';
            s.wallpaperMetaMap[wpName] = { ...(s.wallpaperMetaMap[wpName] || {}), device: next };
            uiState.wallpaperMetaMap = s.wallpaperMetaMap;
            saveSettings();
            setStatus(`Тип обоев «${wpName}»: ${next === 'mobile' ? 'Для телефона' : next === 'desktop' ? 'Для ПК' : 'Универсальные'}.`, 'info');
            renderModal();
            break;
        }

        case 'pair-wp-to-active': {
            const wpName = actEl.getAttribute('data-wp-name') || '';
            const slot = actEl.getAttribute('data-wp-slot') === 'mobile' ? 'mobile' : 'desktop';
            const themeName = uiState.activeStThemeName || getActiveStThemeName();
            if (!wpName || !themeName) break;
            const s = ensureSettingsObject();
            if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') s.pairedWallpapersMap = {};
            const prev = s.pairedWallpapersMap[themeName] || { enabled: true, desktopName: '', mobileName: '' };
            s.pairedWallpapersMap[themeName] = {
                ...prev,
                enabled: true,
                [slot === 'mobile' ? 'mobileName' : 'desktopName']: wpName,
            };
            if (!s.wallpaperMetaMap || typeof s.wallpaperMetaMap !== 'object') s.wallpaperMetaMap = {};
            s.wallpaperMetaMap[wpName] = { ...(s.wallpaperMetaMap[wpName] || {}), device: slot };
            uiState.pairedWallpapersMap = s.pairedWallpapersMap;
            uiState.wallpaperMetaMap = s.wallpaperMetaMap;
            saveSettings();
            setStatus(`Обои «${wpName}» привязаны как ${slot === 'mobile' ? 'мобильные' : 'ПК'} к теме «${themeName}»!`, 'success');
            renderModal();
            break;
        }

        case 'toggle-theme-paired-wp': {
            const themeName = actEl.getAttribute('data-st-theme-name') || '';
            if (!themeName) break;
            const s = ensureSettingsObject();
            if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') s.pairedWallpapersMap = {};
            const prev = s.pairedWallpapersMap[themeName] || {};
            const nextOn = prev.enabled === false;
            s.pairedWallpapersMap[themeName] = { ...prev, enabled: nextOn };
            uiState.pairedWallpapersMap = s.pairedWallpapersMap;
            saveSettings();
            setStatus(`Авто-обои для темы «${themeName}»: ${nextOn ? 'включены ✓' : 'выключены'}.`, 'info');
            renderModal();
            break;
        }

        case 'download-theme-wallpapers': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            const theme = catalogData?.themes?.find(t => t.id === themeId);
            if (!theme) break;
            try {
                setStatus(`Скачиваю обои темы «${theme.title}»...`, 'info', 0);
                const { count } = await downloadThemeWallpapersOnly(theme);
                saveSettings();
                setStatus(count ? `Обои (${count} шт.) сохранены во вкладку «Мои обои»!` : 'Не удалось скачать обои темы.', count ? 'success' : 'error');
                renderModal();
            } catch (err) {
                setStatus(`Ошибка скачивания обоев: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'apply-wallpaper': {
            const wpSrc = actEl.getAttribute('data-wp-src') || '';
            const wpName = actEl.getAttribute('data-wp-name') || 'wallpaper.jpg';
            if (!wpSrc) break;
            try {
                setStatus('Сохраняю и применяю обои...', 'info', 0);
                const savedName = await ensureWallpaperUploaded(wpSrc, wpName, uiState.stBackgroundsSet);
                if (savedName) {
                    uiState.stBackgroundsSet.add(savedName);
                    await applyStBackgroundByName(savedName);
                    uiState.activeStBackgroundName = savedName;
                    await refreshDownloadedBackgroundsList();
                    setStatus(`Обои «${savedName}» применены!`, 'success');
                }
            } catch (err) {
                setStatus(`Ошибка обоев: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'save-wallpaper': {
            const wpSrc = actEl.getAttribute('data-wp-src') || '';
            const wpName = actEl.getAttribute('data-wp-name') || 'wallpaper.jpg';
            if (!wpSrc) break;
            try {
                setStatus('Сохраняю обои в «Мои обои»...', 'info', 0);
                const savedName = await ensureWallpaperUploaded(wpSrc, wpName, uiState.stBackgroundsSet);
                if (savedName) {
                    uiState.stBackgroundsSet.add(savedName);
                    await refreshDownloadedBackgroundsList();
                    setStatus(`Обои «${savedName}» сохранены в «Мои обои»!`, 'success');
                }
            } catch (err) {
                setStatus(`Ошибка сохранения обоев: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'toggle-chat-bind': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            const theme = catalogData?.themes?.find(t => t.id === themeId);
            const chatInfo = getCurrentChatInfo();
            uiState.chatInfo = chatInfo;
            uiState.activeChatKey = chatInfo.chatKey;
            if (!theme) break;
            if (!chatInfo.isOpenChat) {
                uiState.detailThemeId = '';
                uiState.chatPanelOpen = true;
                setStatus('Сначала открой любой чат с ботом — и сможешь закрепить тему!', 'info');
                renderModal();
                break;
            }
            const cur = uiState.chatBindings[chatInfo.chatKey];
            if (cur && cur.stThemeName === theme.stThemeName) {
                delete uiState.chatBindings[chatInfo.chatKey];
                saveSettings();
                await onStChatChanged();
                setStatus(`Тема «${theme.title}» отвязана от чата «${chatInfo.characterName}».`, 'info');
            } else {
                const pair = uiState.pairedWallpapersMap?.[theme.stThemeName] || {};
                const wps = getThemeWallpapers(theme);
                const withWallpapers = pair.enabled !== false;
                uiState.chatBindings[chatInfo.chatKey] = {
                    stThemeName: theme.stThemeName,
                    themeId: theme.id,
                    label: chatInfo.characterName || 'Персонаж',
                    withWallpapers,
                    wallpaperDesktop: pair.desktopName || wps.find(w => w.device === 'desktop')?.filename || '',
                    wallpaperMobile: pair.mobileName || wps.find(w => w.device === 'mobile')?.filename || '',
                    boundAt: new Date().toISOString(),
                };
                saveSettings();
                try {
                    const { appliedWallpapers, savedDesk, savedMob } = await applyBoundThemeImmediately(theme.stThemeName, {
                        catalogTheme: theme,
                        withWallpapers,
                    });
                    if (savedDesk || savedMob) {
                        uiState.chatBindings[chatInfo.chatKey].wallpaperDesktop = savedDesk || uiState.chatBindings[chatInfo.chatKey].wallpaperDesktop;
                        uiState.chatBindings[chatInfo.chatKey].wallpaperMobile = savedMob || uiState.chatBindings[chatInfo.chatKey].wallpaperMobile;
                        saveSettings();
                    }
                    playApplyChime();
                    setStatus(
                        `Тема «${theme.title}» закреплена и сразу применена${appliedWallpapers ? ' с обоями' : ''}!`,
                        'success'
                    );
                } catch (err) {
                    console.error('[Тематека] Ошибка мгновенного применения темы:', err);
                    setStatus(`Тема «${theme.title}» закреплена, но не применилась: ${err?.message || err}`, 'error', 7000);
                }
            }
            renderModal();
            break;
        }

        case 'toggle-chat-bind-local': {
            const localId = actEl.getAttribute('data-local-id') || '';
            const lt = uiState.localThemes.find(x => x.id === localId);
            const chatInfo = getCurrentChatInfo();
            uiState.chatInfo = chatInfo;
            uiState.activeChatKey = chatInfo.chatKey;
            if (!lt) break;
            if (!chatInfo.isOpenChat) {
                uiState.chatPanelOpen = true;
                setStatus('Сначала открой любой чат с ботом — и сможешь закрепить тему!', 'info');
                renderModal();
                break;
            }
            const cur = uiState.chatBindings[chatInfo.chatKey];
            if (cur && cur.stThemeName === lt.stThemeName) {
                delete uiState.chatBindings[chatInfo.chatKey];
                saveSettings();
                await onStChatChanged();
                setStatus(`Тема «${lt.title}» отвязана от чата «${chatInfo.characterName}».`, 'info');
            } else {
                const pair = uiState.pairedWallpapersMap?.[lt.stThemeName] || {};
                const withWallpapers = pair.enabled !== false;
                uiState.chatBindings[chatInfo.chatKey] = {
                    stThemeName: lt.stThemeName,
                    themeId: lt.id,
                    label: chatInfo.characterName || 'Персонаж',
                    withWallpapers,
                    wallpaperDesktop: pair.desktopName || '',
                    wallpaperMobile: pair.mobileName || '',
                    boundAt: new Date().toISOString(),
                };
                saveSettings();
                try {
                    const { appliedWallpapers, savedDesk, savedMob } = await applyBoundThemeImmediately(lt.stThemeName, {
                        localTheme: lt,
                        withWallpapers,
                    });
                    if (savedDesk || savedMob) {
                        uiState.chatBindings[chatInfo.chatKey].wallpaperDesktop = savedDesk || uiState.chatBindings[chatInfo.chatKey].wallpaperDesktop;
                        uiState.chatBindings[chatInfo.chatKey].wallpaperMobile = savedMob || uiState.chatBindings[chatInfo.chatKey].wallpaperMobile;
                        saveSettings();
                    }
                    playApplyChime();
                    setStatus(
                        `Тема «${lt.title}» закреплена и сразу применена${appliedWallpapers ? ' с обоями' : ''}!`,
                        'success'
                    );
                } catch (err) {
                    console.error('[Тематека] Ошибка мгновенного применения личной темы:', err);
                    setStatus(`Тема «${lt.title}» закреплена, но не применилась: ${err?.message || err}`, 'error', 7000);
                }
            }
            renderModal();
            break;
        }

        case 'local-open-form':
            uiState.localDraft = defaultLocalDraft();
            uiState.localFormOpen = true;
            renderModal();
            break;

        case 'local-close-form':
            uiState.localFormOpen = false;
            uiState.localDraft = defaultLocalDraft();
            renderModal();
            break;

        case 'local-pick-icon':
            uiState.localDraft.sketchIconId = actEl.getAttribute('data-icon-id') || 'moon';
            renderModal();
            break;

        case 'local-toggle-color': {
            const col = actEl.getAttribute('data-color') || '';
            if (!col) break;
            const arr = uiState.localDraft.colors || (uiState.localDraft.colors = ['dark']);
            const idx = arr.indexOf(col);
            if (idx >= 0 && arr.length > 1) arr.splice(idx, 1);
            else if (idx < 0) arr.push(col);
            renderModal();
            break;
        }

        case 'local-set-design':
            uiState.localDraft.designStyle = actEl.getAttribute('data-design') === 'minimal' ? 'minimal' : 'detailed';
            renderModal();
            break;

        case 'local-toggle-anim':
            uiState.localDraft.animated = !uiState.localDraft.animated;
            renderModal();
            break;

        case 'local-set-platform': {
            const p = actEl.getAttribute('data-platform') || 'both';
            uiState.localDraft.platform = ['desktop', 'mobile', 'both'].includes(p) ? p : 'both';
            renderModal();
            break;
        }

        case 'local-clear-preview':
            uiState.localDraft.previewDataUrl = '';
            renderModal();
            break;

        case 'local-edit-theme': {
            const localId = actEl.getAttribute('data-local-id') || '';
            const lt = uiState.localThemes.find(x => x.id === localId);
            if (!lt) break;
            uiState.localDraft = {
                editingId: lt.id,
                title: lt.title,
                stTheme: lt.stThemeJson,
                fileLabel: `✓ ${lt.stThemeName}`,
                colors: Array.isArray(lt.colors) && lt.colors.length ? [...lt.colors] : ['dark'],
                accentHex: lt.accentHex || '#f2a7bd',
                designStyle: lt.designStyle || 'detailed',
                animated: Boolean(lt.animated),
                platform: lt.platform || 'both',
                previewDataUrl: lt.previewDataUrl || '',
                sketchIconId: lt.sketchIconId || 'moon',
                wallpaperDesktopDataUrl: lt.wallpaperDesktopDataUrl || '',
                wallpaperMobileDataUrl: lt.wallpaperMobileDataUrl || '',
            };
            uiState.localFormOpen = true;
            renderModal();
            break;
        }

        case 'local-save-theme': {
            const d = uiState.localDraft;
            if (!d.stTheme && !d.editingId) {
                setStatus('Сначала выбери .json или .zip файл темы.', 'error');
                break;
            }
            const cleanTitle = String(d.title || d.stTheme?.name || 'Моя тема').trim().slice(0, 96) || 'Моя тема';
            const stThemeObj = d.stTheme ? { ...d.stTheme, name: cleanTitle } : null;
            const id = d.editingId || buildLocalThemeId(cleanTitle);
            const rec = {
                id,
                title: cleanTitle,
                stThemeName: stThemeObj ? stThemeObj.name : cleanTitle,
                stThemeJson: stThemeObj,
                colors: Array.isArray(d.colors) && d.colors.length ? d.colors : ['dark'],
                accentHex: d.accentHex || '#f2a7bd',
                designStyle: d.designStyle === 'minimal' ? 'minimal' : 'detailed',
                animated: Boolean(d.animated),
                platform: ['desktop', 'mobile', 'both'].includes(d.platform) ? d.platform : 'both',
                previewDataUrl: d.previewDataUrl || '',
                sketchIconId: d.sketchIconId || 'moon',
                wallpaperDesktopDataUrl: d.wallpaperDesktopDataUrl || '',
                wallpaperMobileDataUrl: d.wallpaperMobileDataUrl || '',
                createdAt: new Date().toISOString(),
            };
            try {
                await saveLocalTheme(rec);
                uiState.localThemes = await listLocalThemes();
                uiState.localFormOpen = false;
                uiState.localDraft = defaultLocalDraft();
                setStatus(`Личная тема «${cleanTitle}» сохранена!`, 'success');
            } catch (err) {
                setStatus(`Ошибка сохранения: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'local-apply-theme': {
            const localId = actEl.getAttribute('data-local-id') || '';
            const lt = uiState.localThemes.find(x => x.id === localId);
            if (!lt) break;
            try {
                clearChatThemeOverlay();
                clearChatWallpaperOverlay();
                setStatus(`Применяю «${lt.title}»...`, 'info', 0);
                if (lt.stThemeJson) {
                    await installAndApplyStTheme(lt.stThemeJson, { fallbackName: lt.title, forceUpdate: true });
                } else {
                    selectExistingStTheme(lt.stThemeName);
                }
                uiState.activeStThemeName = lt.stThemeName;
                if (uiState.installWallpapers && (lt.wallpaperDesktopDataUrl || lt.wallpaperMobileDataUrl)) {
                    const existingBgs = await fetchExistingStBackgrounds();
                    let deskName = '';
                    let mobName = '';
                    if (lt.wallpaperDesktopDataUrl) {
                        deskName = await uploadWallpaperBlobToSt(dataUrlToBlob(lt.wallpaperDesktopDataUrl), `${lt.id}-desktop.jpg`, existingBgs);
                    }
                    if (lt.wallpaperMobileDataUrl) {
                        mobName = await uploadWallpaperBlobToSt(dataUrlToBlob(lt.wallpaperMobileDataUrl), `${lt.id}-mobile.jpg`, existingBgs);
                    }
                    if (deskName || mobName) {
                        const s = ensureSettingsObject();
                        s.pairedWallpapersMap[lt.stThemeName] = { desktopName: deskName || mobName, mobileName: mobName || deskName };
                        const isMob = window.matchMedia('(max-width: 768px)').matches;
                        await applyStBackgroundByName(isMob ? (mobName || deskName) : (deskName || mobName));
                        saveSettings();
                    }
                }
                setStatus(`Личная тема «${lt.title}» применена!`, 'success');
                playApplyChime();
            } catch (err) {
                setStatus(`Ошибка применения: ${err?.message || err}`, 'error');
            }
            renderModal();
            break;
        }

        case 'local-delete-theme': {
            const localId = actEl.getAttribute('data-local-id') || '';
            if (!localId) break;
            try {
                await deleteLocalTheme(localId);
                uiState.localThemes = await listLocalThemes();
                setStatus('Локальная тема удалена из списка.', 'info');
            } catch (err) {
                setStatus(`Ошибка удаления: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'toggle-splash':
            uiState.filters.onlySplash = !uiState.filters.onlySplash;
            renderModal();
            break;

        case 'toggle-mobile':
            uiState.filters.onlyMobile = !uiState.filters.onlyMobile;
            renderModal();
            break;

        case 'toggle-expand-series':
            uiState.filters.expandSeries = !uiState.filters.expandSeries;
            renderModal();
            break;

        case 'reset-filters':
            uiState.filters = createDefaultFilters();
            renderModal();
            break;

        case 'clear-author':
            uiState.filters.authorId = 'all';
            renderModal();
            break;

        case 'filter-author': {
            const authorId = actEl.getAttribute('data-author-id') || 'all';
            uiState.filters.authorId = authorId;
            uiState.activeTab = 'showcase';
            uiState.detailThemeId = '';
            renderModal();
            break;
        }

        case 'toggle-sub-author': {
            const authorId = actEl.getAttribute('data-author-id') || '';
            if (authorId) {
                if (uiState.subscribedAuthors.has(authorId)) {
                    uiState.subscribedAuthors.delete(authorId);
                } else {
                    uiState.subscribedAuthors.add(authorId);
                }
                saveSettings();
                renderModal();
            }
            break;
        }

        case 'pick-variant': {
            const seriesId = actEl.getAttribute('data-series-id') || '';
            const themeId = actEl.getAttribute('data-theme-id') || '';
            if (seriesId && themeId) {
                uiState.selectedVariantBySeries[seriesId] = themeId;
                renderModal();
            }
            break;
        }

        case 'set-frame': {
            const cardKey = actEl.getAttribute('data-card-key') || '';
            const frame = actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop';
            if (cardKey) {
                uiState.cardFrameMap[cardKey] = frame;
                const cardEl = actEl.closest('.sttg-card');
                if (cardEl?.querySelector('.sttg-card-carousel')) {
                    scrollCardCarouselToFrame(cardEl, frame, { smooth: true });
                } else {
                    renderModal();
                }
            }
            break;
        }

        case 'set-global-frame': {
            const nextFrame = actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop';
            uiState.globalPreviewFrame = nextFrame;
            uiState.cardFrameMap = {};
            const modalRoot = getModalRoot();
            const backdrop = modalRoot?.getElementById?.('sttgModalBackdrop');
            if (!backdrop) break;
            backdrop.querySelectorAll('.sttg-global-frame-btn').forEach(btn => {
                const isMatch = (btn.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop') === nextFrame;
                btn.classList.toggle('is-on', isMatch);
                btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
            });
            const vh = window.innerHeight || 900;
            backdrop.querySelectorAll('.sttg-card').forEach(cardEl => {
                if (!cardEl.querySelector('.sttg-card-carousel')) return;
                const rect = cardEl.getBoundingClientRect();
                const nearViewport = rect.bottom >= -120 && rect.top <= vh + 120;
                scrollCardCarouselToFrame(cardEl, nextFrame, { smooth: nearViewport });
            });
            break;
        }

        case 'open-detail': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            if (themeId) {
                const switchingVariant = Boolean(uiState.detailThemeId);
                const wantedTab = actEl.getAttribute('data-detail-tab');
                const detailFocus = actEl.getAttribute('data-detail-focus');
                uiState.detailTab = wantedTab === 'splash' ? 'splash' : switchingVariant ? uiState.detailTab : 'previews';
                uiState.detailMediaIndex = -1;
                uiState.detailFrame = 'desktop';
                uiState.detailThemeId = themeId;
                uiState.seenIds.add(themeId);
                saveSettings();
                updateUnreadBadges();
                renderModal();
                if (detailFocus === 'wallpapers') {
                    requestAnimationFrame(() => {
                        getModalRoot().getElementById('sttgDetailWallpapers')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                }
            }
            break;
        }

        case 'close-detail':
            uiState.detailThemeId = '';
            renderModal();
            break;

        case 'set-detail-frame': {
            const wantMobile = actEl.getAttribute('data-frame') === 'mobile';
            uiState.detailFrame = wantMobile ? 'mobile' : 'desktop';
            const detailTheme = catalogData?.themes?.find(t => t.id === uiState.detailThemeId);
            const list = detailTheme ? getThemeMedia(detailTheme).previews : [];
            const idx = list.findIndex(p => p.kind === (wantMobile ? 'mobile' : 'desktop'));
            uiState.detailMediaIndex = idx >= 0 ? idx : -1;
            uiState.detailTab = 'previews';
            renderModal();
            break;
        }

        case 'set-detail-tab':
            uiState.detailTab = actEl.getAttribute('data-tab') === 'splash' ? 'splash' : 'previews';
            renderModal();
            break;

        case 'detail-media-step':
            stepDetailMedia(Number(actEl.getAttribute('data-step')) < 0 ? -1 : 1);
            break;

        case 'detail-media-go': {
            uiState.detailMediaIndex = Math.max(0, Number(actEl.getAttribute('data-index')) || 0);
            uiState.detailTab = 'previews';
            renderModal();
            break;
        }

        case 'like': {
            await toggleThemeLike(actEl.getAttribute('data-theme-id') || '');
            break;
        }

        case 'update-theme': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            await handleUpdateThemeOnly(themeId);
            break;
        }

        case 'install-theme': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            const force = actEl.getAttribute('data-force') === '1';
            await handleInstallOrApplyTheme(themeId, force, undefined);
            break;
        }

        case 'install-theme-no-wp': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            await handleInstallOrApplyTheme(themeId, false, false);
            break;
        }

        case 'apply-theme-with-wp': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            const force = actEl.getAttribute('data-force') === '1';
            const theme = catalogData?.themes?.find(t => t.id === themeId);
            if (theme?.stThemeName) {
                const s = ensureSettingsObject();
                if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') {
                    s.pairedWallpapersMap = {};
                }
                const prev = s.pairedWallpapersMap[theme.stThemeName] || {};
                s.pairedWallpapersMap[theme.stThemeName] = { ...prev, enabled: true };
                uiState.pairedWallpapersMap = s.pairedWallpapersMap;
            }
            await handleInstallOrApplyTheme(themeId, force, true);
            break;
        }

        case 'apply-theme': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            await handleInstallOrApplyTheme(themeId, false, undefined);
            break;
        }

        // --- Конструктор пакета темы для авторов («Предложить тему») ---
        case 'grab-current-st-theme': {
            try {
                const { theme, warnings } = await snapshotCurrentStTheme();
                uiState.submitDraft.stTheme = theme;
                if (!uiState.submitDraft.title) uiState.submitDraft.title = theme.name;
                uiState.submitDraft.stThemeLoadedLabel = `✓ Взята тема «${theme.name}»${warnings.length ? ' (CSS очищен)' : ''}`;
                renderModal();
            } catch (err) {
                setStatus(`Не удалось считать тему: ${err?.message || err}`, 'error');
            }
            break;
        }

        case 'toggle-draft-color': {
            const col = actEl.getAttribute('data-color') || '';
            if (!col) break;
            const arr = uiState.submitDraft.colors;
            const idx = arr.indexOf(col);
            if (idx >= 0 && arr.length > 1) arr.splice(idx, 1);
            else if (idx < 0) arr.push(col);
            renderModal();
            break;
        }

        case 'toggle-draft-style': {
            const st = actEl.getAttribute('data-style') || '';
            if (!st) break;
            const arr = uiState.submitDraft.styles;
            const idx = arr.indexOf(st);
            if (idx >= 0 && arr.length > 1) arr.splice(idx, 1);
            else if (idx < 0) arr.push(st);
            renderModal();
            break;
        }

        case 'toggle-draft-bool': {
            const field = actEl.getAttribute('data-field');
            if (field === 'animated' || field === 'minimalism') {
                uiState.submitDraft[field] = !uiState.submitDraft[field];
                renderModal();
            }
            break;
        }

        case 'set-draft-static':
            uiState.submitDraft.animated = false;
            renderModal();
            break;

        case 'export-theme-pack': {
            try {
                if (!uiState.submitDraft.stTheme) {
                    const snap = await snapshotCurrentStTheme(uiState.submitDraft.title || undefined);
                    uiState.submitDraft.stTheme = snap.theme;
                }
                const { pack, warnings } = buildCreatorThemePack(uiState.submitDraft);
                const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${pack.meta.slug}-theme-pack.json`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1500);
                setStatus(
                    `Пакет ${pack.meta.slug}-theme-pack.json скачан! Теперь отправь его в Telegram-бота модерации.${warnings.length ? ` (${warnings[0]})` : ''}`,
                    'success',
                    6500
                );
            } catch (err) {
                setStatus(`Ошибка сборки пакета: ${err?.message || err}`, 'error');
            }
            break;
        }
    }
}

function onModalInput(e) {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.id === 'sttgSearchInput' && target instanceof HTMLInputElement) {
        uiState.filters.query = target.value;
        const clearBtn = target.parentElement?.querySelector('.sttg-search-clear');
        if (clearBtn instanceof HTMLElement) {
            clearBtn.hidden = !target.value;
        }
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            searchDebounceTimer = null;
            renderCardsOnlyOnSearch();
        }, 120);
        return;
    }

    const localDraftField = target.getAttribute('data-sttg-local-draft');
    if (localDraftField && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
        uiState.localDraft[localDraftField] = target.value;
        return;
    }

    const draftField = target.getAttribute('data-sttg-draft');
    if (draftField && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
        uiState.submitDraft[draftField] = target.value;
        updateLiveSubmitPreview();
    }
}

async function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.readAsDataURL(file);
    });
}

async function onModalChange(e) {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    if (target.matches('[data-sttg-act="change-sort"]') && target instanceof HTMLSelectElement) {
        uiState.filters.sortBy = target.value;
        renderModal();
        return;
    }

    if (target.matches('[data-sttg-opt="install-wallpapers"]') && target instanceof HTMLInputElement) {
        uiState.installWallpapers = target.checked;
        saveSettings();
        return;
    }

    const settingKey = target.getAttribute('data-sttg-setting');
    if (settingKey && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
        const s = ensureSettingsObject();
        if (settingKey === 'primaryCatalogUrl' || settingKey === 'fallbackCatalogUrl') {
            s[settingKey] = sanitizeUrl(target.value, { allowLocalHttp: true });
        } else if (settingKey === 'notifyMode') {
            s.notifyMode = ['all', 'subscribed', 'off'].includes(target.value) ? target.value : 'all';
        } else if (settingKey === 'autoUpdateThemes' && target instanceof HTMLInputElement) {
            s.autoUpdateThemes = target.checked;
            saveSettings();
            renderModal();
            if (s.autoUpdateThemes) void autoUpdateInstalledCatalogThemes({ showToastIfOpen: true });
            return;
        } else if (settingKey === 'applySound' && target instanceof HTMLInputElement) {
            s.applySound = target.checked;
            saveSettings();
            if (s.applySound) playApplyChime();
            renderModal();
            return;
        } else if (settingKey === 'animations' && target instanceof HTMLInputElement) {
            s.animations = target.checked;
            saveSettings();
            renderModal();
            return;
        } else if (settingKey === 'statsEnabled' && target instanceof HTMLInputElement) {
            s.statsEnabled = target.checked;
            if (!s.statsEnabled && catalogData?.themes) {
                for (const t of catalogData.themes) delete t.stats;
                if (uiState.filters.sortBy === 'popular') uiState.filters.sortBy = 'newest';
            } else if (s.statsEnabled && catalogData?.themes) {
                for (const t of catalogData.themes) {
                    if (!t.stats) t.stats = { likes: 0, downloads: 0, liked: false };
                }
                void refreshThemeStats();
            }
            saveSettings();
            renderModal();
            return;
        }
        saveSettings();
        return;
    }

    if (target.matches('[data-sttg-chat-bind-theme]') && target instanceof HTMLSelectElement) {
        uiState.chatBindThemeName = target.value;
        return;
    }

    if (target.matches('[data-sttg-chat-bind-wp]') && target instanceof HTMLInputElement) {
        uiState.chatBindWithWp = target.checked;
        return;
    }

    const uploadBgDevice = target.getAttribute('data-sttg-upload-bg');
    if (uploadBgDevice && target instanceof HTMLInputElement && target.files && target.files[0]) {
        const file = target.files[0];
        const dev = uploadBgDevice === 'mobile' ? 'mobile' : 'desktop';
        try {
            setStatus(`Загружаю обои «${file.name}» в библиотеку...`, 'info', 0);
            const uploadedName = await uploadWallpaperBlobToSt(file, file.name, uiState.stBackgroundsSet);
            if (uploadedName) {
                const s = ensureSettingsObject();
                if (!s.wallpaperMetaMap || typeof s.wallpaperMetaMap !== 'object') s.wallpaperMetaMap = {};
                s.wallpaperMetaMap[uploadedName] = { device: dev, sourceTitle: 'Загружены вручную' };
                uiState.wallpaperMetaMap = s.wallpaperMetaMap;
                saveSettings();
                await refreshDownloadedBackgroundsList();
                setStatus(`Обои «${uploadedName}» добавлены (${dev === 'mobile' ? 'Для телефона' : 'Для ПК'})!`, 'success');
                renderModal();
            }
        } catch (err) {
            setStatus(`Ошибка загрузки обоев: ${err?.message || err}`, 'error');
        } finally {
            target.value = '';
        }
        return;
    }

    const localFileKind = target.getAttribute('data-sttg-local-file');
    if (localFileKind && target instanceof HTMLInputElement && target.files && target.files[0]) {
        const file = target.files[0];
        try {
            if (localFileKind === 'theme') {
                if (/\.zip$/i.test(file.name)) {
                    const extracted = await extractThemeFilesFromZip(file);
                    uiState.localDraft.stTheme = extracted.stTheme;
                    if (!uiState.localDraft.title) uiState.localDraft.title = extracted.stTheme.name;
                    if (extracted.previewDataUrl && !uiState.localDraft.previewDataUrl) uiState.localDraft.previewDataUrl = extracted.previewDataUrl;
                    if (extracted.wallpaperDesktopDataUrl && !uiState.localDraft.wallpaperDesktopDataUrl) uiState.localDraft.wallpaperDesktopDataUrl = extracted.wallpaperDesktopDataUrl;
                    if (extracted.wallpaperMobileDataUrl && !uiState.localDraft.wallpaperMobileDataUrl) uiState.localDraft.wallpaperMobileDataUrl = extracted.wallpaperMobileDataUrl;
                    uiState.localDraft.fileLabel = `✓ ${extracted.stThemeFileName} (из ZIP)`;
                } else {
                    const text = await file.text();
                    const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
                    const { theme } = sanitizeStThemeObject(parsed, file.name.replace(/\.json$/i, ''));
                    uiState.localDraft.stTheme = theme;
                    if (!uiState.localDraft.title) uiState.localDraft.title = theme.name;
                    uiState.localDraft.fileLabel = `✓ ${file.name}`;
                }
            } else if (localFileKind === 'preview') {
                uiState.localDraft.previewDataUrl = await readFileAsDataUrl(file);
            } else if (localFileKind === 'wp-desktop') {
                uiState.localDraft.wallpaperDesktopDataUrl = await readFileAsDataUrl(file);
            } else if (localFileKind === 'wp-mobile') {
                uiState.localDraft.wallpaperMobileDataUrl = await readFileAsDataUrl(file);
            }
            renderModal();
        } catch (err) {
            setStatus(`Не удалось прочитать файл: ${err?.message || err}`, 'error');
        } finally {
            target.value = '';
        }
        return;
    }

    const fileKind = target.getAttribute('data-sttg-file');
    if (fileKind && target instanceof HTMLInputElement && target.files && target.files[0]) {
        const file = target.files[0];
        try {
            if (fileKind === 'st-theme-json') {
                const text = await file.text();
                const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
                const { theme } = sanitizeStThemeObject(parsed, file.name.replace(/\.json$/i, ''));
                uiState.submitDraft.stTheme = theme;
                if (!uiState.submitDraft.title) uiState.submitDraft.title = theme.name;
                uiState.submitDraft.stThemeLoadedLabel = `✓ Загружен ${file.name}`;
            } else if (fileKind === 'preview-desktop') {
                uiState.submitDraft.previewDesktopDataUrl = await readFileAsDataUrl(file);
            } else if (fileKind === 'preview-mobile') {
                uiState.submitDraft.previewMobileDataUrl = await readFileAsDataUrl(file);
            } else if (fileKind === 'wallpaper-desktop') {
                uiState.submitDraft.wallpaperDesktop = {
                    name: file.name,
                    dataUrl: await readFileAsDataUrl(file),
                };
            } else if (fileKind === 'wallpaper-mobile') {
                uiState.submitDraft.wallpaperMobile = {
                    name: file.name,
                    dataUrl: await readFileAsDataUrl(file),
                };
            }
            renderModal();
        } catch (err) {
            setStatus(`Не удалось прочитать файл: ${err?.message || err}`, 'error');
        } finally {
            target.value = '';
        }
    }
}

// ---------------------------------------------------------------------------
// ОТКРЫТИЕ / ЗАКРЫТИЕ И ВСТРАИВАНИЕ В 3 РОДНЫХ АДАПТИВНЫХ МЕСТА SILLYTAVERN
// (0 вмешательства в верхний ряд #top-settings-holder — 100% совместимость с любой темой!)
// ---------------------------------------------------------------------------

export async function openShowcase(initialTab = '') {
    if (!stateHydrated) hydrateStateFromSettings();
    else ensureSettingsObject();
    if (initialTab) uiState.activeTab = initialTab;
    uiState.globalPreviewFrame = 'desktop';
    uiState.cardFrameMap = {};
    uiState.chatInfo = getCurrentChatInfo();
    uiState.activeChatKey = uiState.chatInfo.chatKey;
    isOpen = true;
    const { host } = ensureShadowModalRoot();
    if (shadowStylesReadyPromise) await shadowStylesReadyPromise;
    if (!isOpen) return;
    const backdrop = ensureModalBackdrop();
    syncShadowHostInlineStyle(host, true);
    host.classList.add('is-open');
    backdrop.classList.add('is-open');
    if (!catalogData) {
        await loadCatalog(false);
    } else if (Date.now() - lastCatalogLoadedAt > 5 * 60 * 1000) {
        void loadCatalog(false);
    } else {
        void autoUpdateInstalledCatalogThemes({ showToastIfOpen: true });
    }
    listLocalThemes().then(list => {
        uiState.localThemes = list;
        if (isOpen && (uiState.activeTab === 'installed' || uiState.chatPanelOpen)) renderModal();
    });
    refreshDownloadedBackgroundsList().then(() => {
        if (isOpen) renderModal();
    });
    renderModal();
}

export function closeShowcase() {
    isOpen = false;
    if (viewedCatalogInOpenSession) {
        viewedCatalogInOpenSession = false;
        markAllCurrentNewThemesAsSeen();
    }
    closeImageLightbox(true);
    const backdrop = getModalRoot().getElementById('sttgModalBackdrop');
    if (backdrop) {
        backdrop.classList.remove('is-open');
    }
    const host = shadowHostEl || document.getElementById('sttgShadowHost');
    if (host) {
        syncShadowHostInlineStyle(host, false);
        host.classList.remove('is-open');
    }
}

function bindAccessibleButtonActivate(el, handler) {
    if (!el) return;
    el.addEventListener('click', handler);
    el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handler(e);
        }
    });
}

/**
 * Место 1 — Блок «Тема UI» в Настройках пользователя (User Settings):
 * Нативная кнопка .menu_button (#sttg-theme-ui-btn) сразу под выпадающим списком #themes.
 */
function mountThemeUiButton() {
    if (document.getElementById('sttg-theme-ui-btn')) return;

    const themesSelect = document.getElementById('themes');
    const themesRow = themesSelect?.parentElement;
    const presetsBlock = document.getElementById('UI-presets-block') || themesRow?.parentElement;
    if (!themesRow && !presetsBlock) return;

    const btn = document.createElement('div');
    btn.id = 'sttg-theme-ui-btn';
    btn.className = 'menu_button menu_button_icon margin0 interactable';
    btn.setAttribute('role', 'button');
    btn.setAttribute('aria-label', 'Тематека (Витрина тем)');
    btn.title = 'Открыть Тематеку — витрину и картотеку тем SillyTavern';
    btn.tabIndex = 0;

    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-palette';
    icon.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.textContent = 'Тематека (Витрина тем)';

    const badge = document.createElement('span');
    badge.className = 'sttg-unread-badge';
    badge.setAttribute('data-sttg-unread-badge', '1');
    badge.hidden = true;

    btn.append(icon, label, badge);
    bindAccessibleButtonActivate(btn, e => {
        e.preventDefault();
        void openShowcase();
    });

    if (themesRow && themesRow.parentElement) {
        themesRow.insertAdjacentElement('afterend', btn);
    } else if (presetsBlock) {
        presetsBlock.appendChild(btn);
    }
}

/**
 * Место 2 — Меню расширений «Волшебная палочка» (#extensionsMenu) слева у поля ввода чата:
 * Стандартный пункт .list-group-item.flex-container.flexGap5.interactable (#sttg-wand-btn).
 */
function mountWandMenuButton() {
    document.getElementById('sttg_ext_menu_item')?.remove();
    const extMenu = document.getElementById('extensionsMenu');
    if (!extMenu || document.getElementById('sttg-wand-btn')) return;

    const item = document.createElement('div');
    item.id = 'sttg-wand-btn';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.setAttribute('role', 'button');
    item.setAttribute('aria-label', 'Тематека (Витрина тем)');
    item.title = 'Открыть Тематеку — витрину и картотеку тем SillyTavern';
    item.tabIndex = 0;

    const icon = document.createElement('div');
    icon.className = 'fa-solid fa-palette extensionsMenuExtensionButton';
    icon.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.textContent = 'Тематека (Витрина тем)';

    const badge = document.createElement('span');
    badge.className = 'sttg-unread-badge';
    badge.setAttribute('data-sttg-unread-badge', '1');
    badge.hidden = true;

    item.append(icon, label, badge);
    // Не блокируем всплытие click, чтобы нативный обработчик ST автоматически закрыл #extensionsMenu
    bindAccessibleButtonActivate(item, () => {
        void openShowcase();
    });

    extMenu.appendChild(item);
}

/**
 * Место 3 — Панель «Расширения» (#extensions_settings2 / #extensions_settings):
 * Компактный аккордеон «Витрина тем (Theme Gallery)» с кнопкой открытия, пресетом URL каталога GitHub + локальным фолбэком и уведомлениями.
 */
function mountExtensionSettingsPanel() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host || document.getElementById('sttg_extensions_panel')) return;

    const s = ensureSettingsObject();
    const activePreset = detectCatalogUrlPreset(s.primaryCatalogUrl);
    const html = `
    <div id="sttg_extensions_panel" class="inline-drawer sttg-ext-settings-box">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b class="sttg-ext-drawer-title">
                <i class="fa-solid fa-palette" aria-hidden="true"></i>
                <span>Тематека · Themateka</span>
                <span class="sttg-unread-badge" data-sttg-unread-badge="1" hidden></span>
            </b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
            <div class="sttg-ext-settings-inner">
                <div id="sttg_ext_open_btn" class="menu_button menu_button_icon margin0 sttg-ext-open-btn interactable" role="button" tabindex="0">
                    <i class="fa-solid fa-palette" aria-hidden="true"></i>
                    <span>Открыть Тематеку (Витрина тем)</span>
                    <span class="sttg-unread-badge" data-sttg-unread-badge="1" hidden></span>
                </div>

                <div class="sttg-ext-field">
                    <label for="sttg_ext_skin">Дизайн витрины</label>
                    <select id="sttg_ext_skin" class="text_pole margin0">
                        <option value="sketch" ${s.skin !== 'bloom' ? 'selected' : ''}>✎ Скетчбук (как на сайте)</option>
                        <option value="bloom" ${s.skin === 'bloom' ? 'selected' : ''}>📓 Картотека</option>
                    </select>
                </div>

                <label class="checkbox_label sttg-ext-check" for="sttg_ext_autoupdate">
                    <input id="sttg_ext_autoupdate" type="checkbox" ${s.autoUpdateThemes !== false ? 'checked' : ''} />
                    <span>Автообновление скачанных тем</span>
                </label>
                <label class="checkbox_label sttg-ext-check" for="sttg_ext_anim">
                    <input id="sttg_ext_anim" type="checkbox" ${s.animations !== false ? 'checked' : ''} />
                    <span>Анимации в витрине</span>
                </label>
                <label class="checkbox_label sttg-ext-check" for="sttg_ext_sound">
                    <input id="sttg_ext_sound" type="checkbox" ${s.applySound !== false ? 'checked' : ''} />
                    <span>Звук, когда тема применилась</span>
                </label>
                <label class="checkbox_label sttg-ext-check" for="sttg_ext_stats">
                    <input id="sttg_ext_stats" type="checkbox" ${s.statsEnabled !== false ? 'checked' : ''} />
                    <span>Общие лайки и скачивания</span>
                </label>

                <div id="sttg_ext_reload_btn" class="menu_button menu_button_icon margin0 interactable" role="button" tabindex="0" title="Проверить, нет ли новых тем">
                    <i class="fa-solid fa-rotate" aria-hidden="true"></i>
                    <span>Обновить каталог</span>
                </div>
            </div>
        </div>
    </div>`;

    host.insertAdjacentHTML('beforeend', html);

    bindAccessibleButtonActivate(document.getElementById('sttg_ext_open_btn'), e => {
        e.preventDefault();
        void openShowcase();
    });
    bindAccessibleButtonActivate(document.getElementById('sttg_ext_reload_btn'), async e => {
        e.preventDefault();
        await loadCatalog(true);
    });
    document.getElementById('sttg_ext_skin')?.addEventListener('change', e => {
        const sel = /** @type {HTMLSelectElement} */ (e.target);
        uiState.skin = sel.value === 'bloom' ? 'bloom' : 'sketch';
        saveSettings();
        if (isOpen) renderModal();
    });
    document.getElementById('sttg_ext_autoupdate')?.addEventListener('change', e => {
        const on = /** @type {HTMLInputElement} */ (e.target).checked;
        ensureSettingsObject().autoUpdateThemes = on;
        saveSettings();
        if (on) void autoUpdateInstalledCatalogThemes({ showToastIfOpen: isOpen });
        if (isOpen) renderModal();
    });
    document.getElementById('sttg_ext_anim')?.addEventListener('change', e => {
        ensureSettingsObject().animations = /** @type {HTMLInputElement} */ (e.target).checked;
        saveSettings();
        if (isOpen) renderModal();
    });
    document.getElementById('sttg_ext_sound')?.addEventListener('change', e => {
        const on = /** @type {HTMLInputElement} */ (e.target).checked;
        ensureSettingsObject().applySound = on;
        saveSettings();
        if (on) playApplyChime();
    });
    document.getElementById('sttg_ext_stats')?.addEventListener('change', e => {
        const on = /** @type {HTMLInputElement} */ (e.target).checked;
        const st = ensureSettingsObject();
        st.statsEnabled = on;
        if (!on && catalogData?.themes) {
            for (const t of catalogData.themes) delete t.stats;
        }
        saveSettings();
        if (on) void refreshThemeStats();
        if (isOpen) renderModal();
    });
}

function mountNativeEntryPoints() {
    // Гарантируем, что в верхнем ряду #top-settings-holder нет 10-й кастомной иконки
    document.getElementById('sttg-topbar-drawer')?.remove();
    document.getElementById('sttg-topbar-icon')?.remove();

    mountThemeUiButton();
    mountWandMenuButton();
    mountExtensionSettingsPanel();
    updateUnreadBadges();
}

function syncExtensionSettingsPanel() {
    const s = uiState.settings;
    const skinSel = document.getElementById('sttg_ext_skin');
    if (skinSel instanceof HTMLSelectElement) skinSel.value = uiState.skin;
    const autoUp = document.getElementById('sttg_ext_autoupdate');
    if (autoUp instanceof HTMLInputElement) autoUp.checked = s.autoUpdateThemes !== false;
    const anim = document.getElementById('sttg_ext_anim');
    if (anim instanceof HTMLInputElement) anim.checked = s.animations !== false;
    const snd = document.getElementById('sttg_ext_sound');
    if (snd instanceof HTMLInputElement) snd.checked = s.applySound !== false;
    const sts = document.getElementById('sttg_ext_stats');
    if (sts instanceof HTMLInputElement) sts.checked = s.statsEnabled !== false;
}

function registerSlashCommands() {
    try {
        const ctx = getStContext();
        if (!ctx?.SlashCommandParser || !ctx?.SlashCommand) return;
        ctx.SlashCommandParser.addCommandObject(
            ctx.SlashCommand.fromProps({
                name: 'themateka',
                aliases: ['themes', 'тематека', 'витрина'],
                callback: async () => {
                    await openShowcase();
                    return '';
                },
                helpString: 'Открыть Тематеку — витрину и картотеку тем SillyTavern.',
            })
        );
    } catch {
        /* slash-команды опциональны */
    }
}

async function initExtension() {
    hydrateStateFromSettings();
    ensureGlobalFontFaces();
    ensureShadowModalRoot();
    mountNativeEntryPoints();
    setTimeout(mountNativeEntryPoints, 800);
    const ctx = getStContext();
    if (ctx?.eventSource && ctx?.event_types?.APP_READY) {
        ctx.eventSource.on(ctx.event_types.APP_READY, () => {
            mountNativeEntryPoints();
            void onStChatChanged();
            void autoUpdateInstalledCatalogThemes({ showToastIfOpen: false });
        });
    }
    if (ctx?.eventSource && ctx?.event_types?.CHAT_CHANGED) {
        ctx.eventSource.on(ctx.event_types.CHAT_CHANGED, () => {
            void onStChatChanged();
        });
    }
    registerSlashCommands();
    listLocalThemes().then(list => {
        uiState.localThemes = list;
    });

    initSlopiThemeFeatures(() => ({
        activeThemeName: getActiveStThemeName(),
        pairedBgMap: ensureSettingsObject().pairedWallpapersMap || {},
        onApplyBackground: bgName => {
            void applyStBackgroundByName(bgName);
        },
    }));

    document.addEventListener('keydown', e => {
        if (!lightboxState && isOpen && uiState.detailThemeId && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const rawTarget = typeof e.composedPath === 'function' && e.composedPath().length ? e.composedPath()[0] : e.target;
            const typing = rawTarget instanceof HTMLElement && (rawTarget.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(rawTarget.tagName));
            if (!typing) {
                e.preventDefault();
                stepDetailMedia(e.key === 'ArrowLeft' ? -1 : 1);
                return;
            }
        }
        if (e.key === 'Escape' && isOpen) {
            if (uiState.detailThemeId) {
                uiState.detailThemeId = '';
                renderModal();
            } else {
                closeShowcase();
            }
        }
    });

    document.addEventListener('change', e => {
        if (busyInstalling) return;
        const t = /** @type {HTMLElement|null} */ (e.target);
        if (t && t.id === 'themes') {
            uiState.activeStThemeName = getActiveStThemeName();
            if (!getActiveChatOverlayThemeName() && hasUpdatedThemeInCache(uiState.activeStThemeName)) {
                const selectedName = uiState.activeStThemeName;
                setTimeout(() => {
                    if (!busyInstalling && !getActiveChatOverlayThemeName() && getActiveStThemeName() === selectedName) {
                        void applyStThemeByNameWithCache(selectedName);
                    }
                }, 0);
            }
            if (isOpen) renderModal();
        }
    });

    await loadCatalog(false);
    setTimeout(() => {
        void autoUpdateInstalledCatalogThemes({ showToastIfOpen: false });
    }, 1600);
    void onStChatChanged();
    maybeNotifyStartupNewThemes();
}

async function onStChatChanged() {
    if (chatSwitchInFlight) return;
    chatSwitchInFlight = true;
    try {
        const s = ensureSettingsObject();
        const chatInfo = getCurrentChatInfo();
        uiState.chatInfo = chatInfo;
        uiState.activeChatKey = chatInfo.chatKey;
        const binding =
            (chatInfo.chatKey && uiState.chatBindings?.[chatInfo.chatKey]) ||
            (chatInfo.characterKey && uiState.chatBindings?.[chatInfo.characterKey]) ||
            null;
        if (binding && binding.stThemeName) {
            lastBoundChatActive = true;
            const matchedCatalog = catalogData?.themes?.find(t => t.stThemeName === binding.stThemeName || (binding.themeId && t.id === binding.themeId)) || null;
            const matchedLocal = uiState.localThemes?.find(x => (x.stThemeName || x.title) === binding.stThemeName || (binding.themeId && x.id === binding.themeId)) || null;
            const themeObj = await resolveThemeObjectForOverlay(binding.stThemeName, {
                catalogTheme: matchedCatalog,
                localTheme: matchedLocal,
            });
            if (themeObj) {
                applyChatThemeOverlay(themeObj, binding.stThemeName);
                syncSlopiThemeFeatures(binding.stThemeName);
            }
            const pair = uiState.pairedWallpapersMap?.[binding.stThemeName];
            const allowWp = binding.withWallpapers !== false && (!pair || pair.enabled !== false);
            if (allowWp) {
                const isMob = window.matchMedia('(max-width: 768px)').matches;
                const bgName = isMob
                    ? (pair?.mobileName || binding.wallpaperMobile || pair?.desktopName || binding.wallpaperDesktop)
                    : (pair?.desktopName || binding.wallpaperDesktop || pair?.mobileName || binding.wallpaperMobile);
                if (bgName) {
                    applyChatWallpaperOverlay(bgName);
                    const expectedChatKey = chatInfo.chatKey;
                    const expectedCharKey = chatInfo.characterKey;
                    setTimeout(() => {
                        const nowInfo = getCurrentChatInfo();
                        if (nowInfo.chatKey === expectedChatKey && nowInfo.characterKey === expectedCharKey) {
                            applyChatWallpaperOverlay(bgName);
                        }
                    }, 90);
                }
            } else {
                clearChatWallpaperOverlay();
            }
        } else {
            lastBoundChatActive = false;
            clearChatThemeOverlay();
            clearChatWallpaperOverlay();
            syncSlopiThemeFeatures(getActiveStThemeName());
        }
        if (isOpen) renderModal();
    } catch {
        /* тихо игнорируем сбои при переключении чата */
    } finally {
        chatSwitchInFlight = false;
    }
}

if (typeof window !== 'undefined' && window.jQuery) {
    window.jQuery(() => {
        void initExtension();
    });
} else if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        void initExtension();
    });
}
