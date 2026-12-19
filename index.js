// SillyTavern-Themateka — Тематека · Themateka (Витрина и картотека тем для SillyTavern).
// Безопасная архитектура: 0 eval, 0 стороннего JS из тем, строгий escapeHtml и белые списки URL/цветов.

import { escapeHtml, normalizeCatalog, sanitizeUrl, sanitizeStThemeObject } from './src/security.js';
import { decorateSketchShell } from './src/sketch-ui.js';
import {
    CATALOG_PRESET_URLS,
    SLOPPY_HELPER_BOT_URL,
    STYLE_LABELS,
    detectCatalogUrlPreset,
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
} from './src/catalog-core.js';
import {
    getStContext,
    getActiveStThemeName,
    isThemeInStDropdown,
    selectExistingStTheme,
    installAndApplyStTheme,
    fetchExistingStBackgrounds,
    ensureWallpaperUploaded,
    applyStBackgroundByName,
    snapshotCurrentStTheme,
} from './src/st-bridge.js';
import {
    initSlopiThemeFeatures,
    syncSlopiThemeFeatures,
    playDeclarativeThemeSplash,
} from './src/slopi-features.js';

const SETTINGS_KEY = 'themeGallery';
const LOCAL_SITE_DIR = new URL('./site/', import.meta.url).pathname;
const LOCAL_CATALOG_URL = new URL('./site/catalog.json', import.meta.url).pathname;

function defaultSettings() {
    return {
        skin: 'sketch', // 'sketch' | 'bloom' (старое 'dark' превращается в 'sketch')
        // Умная цепочка по умолчанию: 1) GitHub Raw (мгновенно после пуша бота) -> 2) GitHub Pages -> 3) локальный site/catalog.json
        primaryCatalogUrl: CATALOG_PRESET_URLS.githubRaw,
        fallbackCatalogUrl: CATALOG_PRESET_URLS.githubPages,
        notifyMode: 'off', // уведомления о новинках убраны: о новых темах говорит бейдж «Новинки»
        animations: true,
        applySound: true,
        seenThemeIds: [],
        subscribedAuthors: ['slopi'],
        installedThemes: {}, // themeId -> { version, stThemeName, installedAt }
        pairedWallpapersMap: {}, // stThemeName -> { desktopName, mobileName }
        installWallpapersByDefault: true,
    };
}

let catalogData = null;
let statsBusy = false;
let isOpen = false;
let busyInstalling = false;
let stateHydrated = false;

const uiState = {
    mode: 'st',
    skin: 'sketch',
    activeTab: 'showcase', // 'showcase' | 'whatsnew' | 'authors' | 'installed' | 'submit'
    sourcePanelOpen: false,
    detailThemeId: '',
    detailFrame: 'desktop',
    installWallpapers: true,
    filters: createDefaultFilters(),
    selectedVariantBySeries: {},
    cardFrameMap: {},
    activeStThemeName: '',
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
    uiState.installedMap = Object.assign({}, s.installedThemes || {});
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
    const ctx = getStContext();
    if (ctx && typeof ctx.saveSettingsDebounced === 'function') {
        ctx.saveSettingsDebounced();
    }
    syncExtensionSettingsPanel();
}

function setStatus(text, kind = 'info', autoHideMs = 4500) {
    uiState.statusBanner = text ? { text, kind } : null;
    renderModal();
    if (text && autoHideMs > 0) {
        setTimeout(() => {
            if (uiState.statusBanner && uiState.statusBanner.text === text) {
                uiState.statusBanner = null;
                if (isOpen) renderModal();
            }
        }, autoHideMs);
    }
}

/**
 * Синхронизирует карту установленных тем с реальным списком #themes в SillyTavern.
 */
function syncDetectedLocalStThemes() {
    uiState.activeStThemeName = getActiveStThemeName();
    if (!catalogData || !Array.isArray(catalogData.themes)) return;

    const s = ensureSettingsObject();
    if (!s.pairedWallpapersMap || typeof s.pairedWallpapersMap !== 'object') {
        s.pairedWallpapersMap = {};
    }

    let changed = false;
    for (const t of catalogData.themes) {
        if (isThemeInStDropdown(t.stThemeName)) {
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
                    desktopName: t.capabilities.pairedWallpapers.desktopName,
                    mobileName: t.capabilities.pairedWallpapers.mobileName,
                };
                changed = true;
            }
        }
    }
    if (changed) {
        s.installedThemes = Object.assign({}, uiState.installedMap);
    }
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
            const fetchOpts = { cache: 'no-cache' };
            if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && /^https?:\/\//i.test(url)) {
                fetchOpts.signal = AbortSignal.timeout(5500);
            }
            const resp = await fetch(url, fetchOpts);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const raw = await resp.json();
            const baseDir = url.includes('/') ? url.slice(0, url.lastIndexOf('/') + 1) : LOCAL_SITE_DIR;
            catalogData = normalizeCatalog(raw, baseDir, { allowLocalHttp: true });
            refreshThemeStats();
            syncDetectedLocalStThemes();
            updateUnreadBadges();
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
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        chimeCtx = chimeCtx || new AC();
        const ctx = chimeCtx;
        if (ctx.state === 'suspended') void ctx.resume();
        const t0 = ctx.currentTime + 0.02;
        const master = ctx.createGain();
        master.gain.value = 0.16;
        // лёгкое «эхо», чтобы звенело как стеклянная баночка
        const delay = ctx.createDelay();
        delay.delayTime.value = 0.18;
        const fb = ctx.createGain();
        fb.gain.value = 0.28;
        delay.connect(fb).connect(delay);
        master.connect(ctx.destination);
        master.connect(delay);
        delay.connect(ctx.destination);
        // ми-мажорное арпеджио вверх + искорка
        const notes = [659.25, 830.61, 987.77, 1318.51];
        notes.forEach((f, i) => {
            const t = t0 + i * 0.085;
            const o = ctx.createOscillator();
            const o2 = ctx.createOscillator();
            const g = ctx.createGain();
            o.type = 'sine';
            o2.type = 'triangle';
            o.frequency.value = f;
            o2.frequency.value = f * 2.01;
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(i === notes.length - 1 ? 0.9 : 0.6, t + 0.012);
            g.gain.exponentialRampToValueAtTime(0.0001, t + (i === notes.length - 1 ? 1.4 : 0.55));
            const g2 = ctx.createGain();
            g2.gain.value = 0.18;
            o.connect(g);
            o2.connect(g2).connect(g);
            g.connect(master);
            o.start(t);
            o2.start(t);
            o.stop(t + 1.5);
            o2.stop(t + 1.5);
        });
    } catch {
        /* звук — не обязательная часть */
    }
}

// ---------------------------------------------------------------------------
// ПРЕВЬЮ НА ВЕСЬ ЭКРАН (клик по картинке в карточке и в подробностях)
// ---------------------------------------------------------------------------

let lightboxState = null;

function closeImageLightbox() {
    const lb = document.getElementById('sttgLightbox');
    if (!lb) return;
    lb.classList.remove('is-on');
    document.removeEventListener('keydown', onLightboxKey, true);
    setTimeout(() => lb.remove(), 220);
    lightboxState = null;
}

function onLightboxKey(e) {
    if (!lightboxState) return;
    if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeImageLightbox();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key.toLowerCase() === 'm' || e.key.toLowerCase() === 'ь') {
        e.preventDefault();
        e.stopPropagation();
        if (lightboxState.frames.length > 1) {
            lightboxState.frame = lightboxState.frame === 'mobile' ? 'desktop' : 'mobile';
            paintLightbox();
        }
    }
}

function paintLightbox() {
    const lb = document.getElementById('sttgLightbox');
    if (!lb || !lightboxState) return;
    const { theme, frame, frames } = lightboxState;
    const src = frame === 'mobile' ? theme.files.previewMobile : theme.files.previewDesktop;
    const img = lb.querySelector('.sttg-lb-img');
    img.classList.remove('is-zoomed');
    img.style.transformOrigin = '';
    img.src = sanitizeUrl(src || '', { allowLocalHttp: true });
    img.alt = theme.title;
    lb.querySelector('.sttg-lb-title').textContent = theme.title;
    lb.classList.toggle('is-mobile', frame === 'mobile');
    lb.querySelectorAll('[data-lb-frame]').forEach(b => {
        const on = b.getAttribute('data-lb-frame') === frame;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.hidden = frames.length < 2;
    });
}

function openImageLightbox(themeId, frame = 'desktop') {
    const theme = catalogData?.themes.find(t => t.id === themeId);
    if (!theme) return;
    const frames = ['desktop', 'mobile'].filter(f => (f === 'mobile' ? theme.files?.previewMobile : theme.files?.previewDesktop));
    if (!frames.length) return;
    lightboxState = { theme, frame: frames.includes(frame) ? frame : frames[0], frames };
    document.getElementById('sttgLightbox')?.remove();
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
                <button type="button" class="sttg-lb-btn" data-lb-frame="desktop">🖥 ПК</button>
                <button type="button" class="sttg-lb-btn" data-lb-frame="mobile">📱 Телефон</button>
            </div>
            <button type="button" class="sttg-lb-btn sttg-lb-close" data-lb-close aria-label="Закрыть">✕</button>
        </div>
        <div class="sttg-lb-stage" data-lb-close>
            <img class="sttg-lb-img" alt="" draggable="false" />
        </div>
        <div class="sttg-lb-hint">клик по картинке — приблизить · Esc — закрыть${frames.length > 1 ? ' · ← → — ПК / телефон' : ''}</div>`;
    document.body.appendChild(lb);
    paintLightbox();
    const img = lb.querySelector('.sttg-lb-img');
    lb.addEventListener('click', e => {
        const t = e.target;
        if (!(t instanceof Element)) return;
        const fb = t.closest('[data-lb-frame]');
        if (fb) {
            lightboxState.frame = fb.getAttribute('data-lb-frame') === 'mobile' ? 'mobile' : 'desktop';
            paintLightbox();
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
// Сервер: server-and-bot (GET /api/stats, POST /api/stats/like|download).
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
    const base = String(catalogData?.statsApiUrl || '').replace(/\/+$/, '');
    return base ? `${base}${suffix}` : '';
}

function statsFetchOptions(extra = {}) {
    const opts = { cache: 'no-store', credentials: 'omit', ...extra };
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
    const theme = catalogData?.themes.find(t => t.id === themeId);
    if (!theme?.stats) return;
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

async function handleInstallOrApplyTheme(themeId, forceInstall = false) {
    if (busyInstalling || !catalogData) return;
    const theme = catalogData.themes.find(t => t.id === themeId);
    if (!theme) return;

    busyInstalling = true;
    try {
        const alreadyInSt = isThemeInStDropdown(theme.stThemeName);

        if (alreadyInSt && !forceInstall) {
            selectExistingStTheme(theme.stThemeName);
        } else {
            if (!theme.files?.themeJson) {
                throw new Error('У карточки темы не указан файл theme.json.');
            }
            setStatus(`Загружаю тему «${theme.title}»...`, 'info', 0);
            const resp = await fetch(theme.files.themeJson, { cache: 'no-cache' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status} при скачивании JSON темы.`);
            const rawJson = await resp.json();
            await installAndApplyStTheme(rawJson, {
                fallbackName: theme.stThemeName || theme.title,
                forceUpdate: forceInstall,
            });
            postThemeStat('download', { themeId: theme.id }).then(res => {
                if (res && theme.stats && Number.isFinite(res.downloads)) {
                    theme.stats.downloads = res.downloads;
                    if (isOpen) renderModal();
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

        // Установка и применение парных обоев (ПК + Телефон)
        if (uiState.installWallpapers && (theme.files?.wallpaperDesktop || theme.files?.wallpaperMobile)) {
            const existingBgs = await fetchExistingStBackgrounds();
            const deskTarget = theme.capabilities?.pairedWallpapers?.desktopName || `${theme.slug}-desktop.jpg`;
            const mobTarget = theme.capabilities?.pairedWallpapers?.mobileName || `${theme.slug}-mobile.jpg`;

            let savedDesk = '';
            let savedMob = '';
            if (theme.files.wallpaperDesktop) {
                savedDesk = await ensureWallpaperUploaded(theme.files.wallpaperDesktop, deskTarget, existingBgs);
            }
            if (theme.files.wallpaperMobile) {
                savedMob = await ensureWallpaperUploaded(theme.files.wallpaperMobile, mobTarget, existingBgs);
            }

            if (savedDesk || savedMob) {
                const s = ensureSettingsObject();
                s.pairedWallpapersMap[theme.stThemeName] = {
                    desktopName: savedDesk || savedMob,
                    mobileName: savedMob || savedDesk,
                };
                const isMob = window.matchMedia('(max-width: 768px)').matches;
                const bgToApply = isMob ? (savedMob || savedDesk) : (savedDesk || savedMob);
                if (bgToApply) {
                    await applyStBackgroundByName(bgToApply);
                }
            }
        }

        // Включаем встроенную автоматику фирменных тем Слоппи (заставка / кнопка верхней панели / CSS-спойлер)
        syncSlopiThemeFeatures(theme.stThemeName);
        if (theme.capabilities?.loadingSplash?.enabled) {
            playDeclarativeThemeSplash(theme.capabilities.loadingSplash);
        }

        saveSettings();
        updateUnreadBadges();
        setStatus(`Тема «${theme.title}» применена!`, 'success');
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
    let backdrop = document.getElementById('sttgModalBackdrop');
    if (backdrop) return backdrop;

    backdrop = document.createElement('div');
    backdrop.id = 'sttgModalBackdrop';
    backdrop.className = 'sttg-backdrop';
    document.body.appendChild(backdrop);

    backdrop.addEventListener('mousedown', e => {
        if (e.target === backdrop) {
            closeShowcase();
        }
    });

    backdrop.addEventListener('click', onModalClick);
    backdrop.addEventListener('input', onModalInput);
    backdrop.addEventListener('change', onModalChange);

    return backdrop;
}

function renderModal() {
    const backdrop = ensureModalBackdrop();
    if (!isOpen) return;
    syncDetectedLocalStThemes();
    const cat = catalogData || { title: 'Тематека · Themateka', authors: [], themes: [] };
    const scrolls = rememberScroll(backdrop);
    backdrop.innerHTML = renderFullShowcaseHtml(cat, uiState);
    decorateSketchShell(backdrop);
    restoreScroll(backdrop, scrolls);
}

/**
 * Перерисовка витрины меняет innerHTML целиком, и все прокрутки сбрасывались наверх
 * (переключение ПК/телефон, «Применить», открытие карточки). Запоминаем, где стоял
 * каждый прокручиваемый блок, и возвращаем его на место после перерисовки.
 */
function scrollKey(el, root) {
    if (el === root) return ':root';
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
    const backdrop = document.getElementById('sttgModalBackdrop');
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
                <div class="sttg-empty-icon">🔍</div>
                <h3>Ничего не нашлось под запрос</h3>
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="reset-filters">Сбросить фильтры</button>
               </div>`;
    if (wrapper.firstElementChild) {
        grid.replaceWith(wrapper.firstElementChild);
    }
    decorateSketchShell(backdrop);
}

function updateLiveSubmitPreview() {
    const backdrop = document.getElementById('sttgModalBackdrop');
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
            renderModal();
            break;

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

        case 'zoom-image':
            openImageLightbox(actEl.getAttribute('data-theme-id') || '', actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop');
            break;

        case 'apply-url-preset': {
            const preset = actEl.getAttribute('data-preset') || 'local';
            applyCatalogPresetToSettings(preset);
            saveSettings();
            await loadCatalog(true);
            renderModal();
            break;
        }

        case 'reload-catalog':
            await loadCatalog(true);
            break;

        case 'switch-tab': {
            const nextTab = actEl.getAttribute('data-tab') || 'showcase';
            uiState.activeTab = nextTab;
            uiState.detailThemeId = '';
            renderModal();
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
            break;

        case 'set-color':
            uiState.filters.color = actEl.getAttribute('data-color') || 'all';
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
                renderModal();
            }
            break;
        }

        case 'open-detail': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            if (themeId) {
                uiState.detailThemeId = themeId;
                uiState.seenIds.add(themeId);
                saveSettings();
                updateUnreadBadges();
                renderModal();
            }
            break;
        }

        case 'close-detail':
            uiState.detailThemeId = '';
            renderModal();
            break;

        case 'set-detail-frame':
            uiState.detailFrame = actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop';
            renderModal();
            break;

        case 'like': {
            await toggleThemeLike(actEl.getAttribute('data-theme-id') || '');
            break;
        }

        case 'install-theme': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            const force = actEl.getAttribute('data-force') === '1';
            await handleInstallOrApplyTheme(themeId, force);
            break;
        }

        case 'apply-theme': {
            const themeId = actEl.getAttribute('data-theme-id') || '';
            await handleInstallOrApplyTheme(themeId, false);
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
        renderCardsOnlyOnSearch();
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
        }
        saveSettings();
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
    isOpen = true;
    const backdrop = ensureModalBackdrop();
    backdrop.classList.add('is-open');
    if (!catalogData) {
        await loadCatalog(false);
    }
    renderModal();
}

export function closeShowcase() {
    isOpen = false;
    const backdrop = document.getElementById('sttgModalBackdrop');
    if (backdrop) {
        backdrop.classList.remove('is-open');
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

                <label class="checkbox_label sttg-ext-check" for="sttg_ext_anim">
                    <input id="sttg_ext_anim" type="checkbox" ${s.animations !== false ? 'checked' : ''} />
                    <span>Анимации в витрине</span>
                </label>
                <label class="checkbox_label sttg-ext-check" for="sttg_ext_sound">
                    <input id="sttg_ext_sound" type="checkbox" ${s.applySound !== false ? 'checked' : ''} />
                    <span>Звук, когда тема применилась</span>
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
    const anim = document.getElementById('sttg_ext_anim');
    if (anim instanceof HTMLInputElement) anim.checked = s.animations !== false;
    const snd = document.getElementById('sttg_ext_sound');
    if (snd instanceof HTMLInputElement) snd.checked = s.applySound !== false;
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
    mountNativeEntryPoints();
    setTimeout(mountNativeEntryPoints, 800);
    const ctx = getStContext();
    if (ctx?.eventSource && ctx?.event_types?.APP_READY) {
        ctx.eventSource.on(ctx.event_types.APP_READY, mountNativeEntryPoints);
    }
    registerSlashCommands();

    initSlopiThemeFeatures(() => ({
        activeThemeName: getActiveStThemeName(),
        pairedBgMap: ensureSettingsObject().pairedWallpapersMap || {},
        onApplyBackground: bgName => {
            void applyStBackgroundByName(bgName);
        },
    }));

    document.addEventListener('keydown', e => {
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
        const t = /** @type {HTMLElement|null} */ (e.target);
        if (t && t.id === 'themes') {
            uiState.activeStThemeName = getActiveStThemeName();
            if (isOpen) renderModal();
        }
    });

    await loadCatalog(false);
    maybeNotifyStartupNewThemes();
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
