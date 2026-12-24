// Автоматическая встроенная поддержка фирменных фич тем Слоппи (без ручного патча index.html и без галочек!).
// Если на локальной SillyTavern Слоппи патч в public/index.html уже установлен, модуль аккуратно определяет его
// и не дублирует кнопку #ptTopBarToggle, спойлер #ptCustomCssToggle и якорь редактирования.

import { sanitizeHexColor } from './security.js';

const POTOSKUEM_THEME_TO_VARIANT = {
    'Русская тоска · Потоскуем': 'red',
    'Русская тоска · Потоскуем (Лампа)': 'lamp',
    'Русская тоска · Потоскуем (Голубой)': 'blue',
    'Русская тоска · Потоскуем (Фитолампа)': 'phyto',
    'Русская тоска · Потоскуем (Новогодний)': 'ny',
};

const SLOPI_THEME_PREFIXES = [
    'Русская тоска · Потоскуем',
    'Куранты ·',
    'Ведьмин час ·',
    'Петербург-96 ·',
    'Снежный шар ·',
];

let initialized = false;
let customCssOpen = false;
let settleTimer = null;
let editAnchorStop = null;
/** @type {() => { activeThemeName: string, pairedBgMap: Record<string, { desktopName: string, mobileName: string }>, onApplyBackground?: (bgName: string) => void }} */
let getRuntimeContext = () => ({ activeThemeName: '', pairedBgMap: {} });
let lastViewportMobile = null;

/**
 * Проверяет, установлен ли локальный патч Слоппи в public/index.html, чтобы никогда не дублировать элементы.
 * @returns {boolean}
 */
export function hasNativeLocalPotoskuemPatch() {
    if (typeof document === 'undefined') return false;
    if (document.querySelector('link[href*="rt-potoskuem-splash"]')) return true;
    const existingBtn = document.getElementById('ptTopBarToggle');
    if (existingBtn && !existingBtn.dataset.sttgManaged) return true;
    const existingCssBtn = document.getElementById('ptCustomCssToggle');
    if (existingCssBtn && !existingCssBtn.dataset.sttgManaged) return true;
    return false;
}

/**
 * Возвращает ключ заставки «Потоскуем» ('red' | 'lamp' | 'blue' | 'phyto' | 'ny' | '') по имени темы ST.
 * @param {string} themeName
 * @returns {string}
 */
export function detectPotoskuemVariant(themeName) {
    const clean = String(themeName || '').trim();
    return POTOSKUEM_THEME_TO_VARIANT[clean] || '';
}

/**
 * Проверяет, принадлежит ли активная тема авторским сериям Слоппи.
 * @param {string} themeName
 * @returns {boolean}
 */
export function isSlopiAuthorTheme(themeName) {
    const clean = String(themeName || '').trim();
    if (!clean) return false;
    return SLOPI_THEME_PREFIXES.some(prefix => clean.startsWith(prefix));
}

function readCurrentStThemeName() {
    const ctx = getRuntimeContext();
    if (ctx.activeThemeName) return ctx.activeThemeName;
    const sel = document.getElementById('themes');
    if (sel instanceof HTMLSelectElement && sel.value) return sel.value;
    return '';
}

function setTopBarOpen(bar, btn, wrap, open) {
    if (!bar) return;
    if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
    }
    bar.classList.toggle('pt-etb-open', open);
    bar.classList.toggle('pt-etb-closed', !open);
    bar.classList.remove('pt-etb-settled');
    bar.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (wrap) wrap.classList.toggle('pt-etb-is-open', open);
    if (btn) {
        btn.classList.toggle('is-open', open);
        btn.classList.toggle('openIcon', open);
        btn.classList.toggle('closedIcon', !open);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (open) {
        const reduced = document.body && document.body.classList.contains('reduced-motion');
        if (reduced) {
            bar.classList.add('pt-etb-settled');
        } else {
            settleTimer = setTimeout(() => {
                settleTimer = null;
                if (bar.classList.contains('pt-etb-open')) {
                    bar.classList.add('pt-etb-settled');
                }
            }, 270);
        }
    }
}

function syncCollapsibleTopBar(themeName) {
    // Если в index.html уже работает нативный скрипт Слоппи — уступаем ему на 100%, чтобы не дублировать кнопку
    if (hasNativeLocalPotoskuemPatch()) return;

    const bar = document.getElementById('extensionTopBar');
    if (!bar || !bar.parentNode) return;

    const variant = detectPotoskuemVariant(themeName);
    let wrap = document.getElementById('ptTopBarToggleWrap');
    let btn = document.getElementById('ptTopBarToggle');

    if (!variant) {
        if (wrap && wrap.dataset.sttgManaged) {
            bar.classList.remove('pt-etb-managed', 'pt-etb-open', 'pt-etb-closed', 'pt-etb-settled');
            bar.removeAttribute('aria-hidden');
            wrap.hidden = true;
            wrap.classList.remove('pt-etb-is-open');
            if (btn) {
                btn.classList.remove('is-open', 'openIcon');
                btn.classList.add('closedIcon');
                btn.setAttribute('aria-expanded', 'false');
            }
        }
        return;
    }

    if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'ptTopBarToggleWrap';
        wrap.className = 'pt-etb-toggle-wrap';
        wrap.dataset.sttgManaged = '1';

        btn = document.createElement('button');
        btn.id = 'ptTopBarToggle';
        btn.type = 'button';
        btn.className = 'pt-etb-toggle closedIcon';
        btn.dataset.sttgManaged = '1';
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-controls', 'extensionTopBar');
        btn.setAttribute('title', 'Панель чата');

        const icon = document.createElement('span');
        icon.className = 'pt-etb-toggle-icon';
        icon.setAttribute('aria-hidden', 'true');
        btn.appendChild(icon);

        btn.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();
            const currentBar = document.getElementById('extensionTopBar');
            if (!currentBar || !detectPotoskuemVariant(readCurrentStThemeName())) return;
            const nextOpen = !currentBar.classList.contains('pt-etb-open');
            setTopBarOpen(currentBar, btn, wrap, nextOpen);
        });

        wrap.appendChild(btn);
    }

    wrap.hidden = false;
    if (wrap.nextElementSibling !== bar) {
        bar.parentNode.insertBefore(wrap, bar);
    }
    if (!bar.classList.contains('pt-etb-managed')) {
        bar.classList.add('pt-etb-managed');
        setTopBarOpen(bar, btn, wrap, false);
    }
}

function formatCssSizeLabel(ta) {
    const len = ta && ta.value ? ta.value.length : 0;
    if (len >= 100000) return `Показать редактор CSS (${(len / 1048576).toFixed(1)} МБ)`;
    if (len >= 1024) return `Показать редактор CSS (${Math.round(len / 1024)} КБ)`;
    return 'Показать редактор CSS';
}

function setCustomCssExpanded(expanded) {
    const ta = document.getElementById('customCSS');
    const taWrap = document.getElementById('CustomCSS-textAreaBlock');
    const btn = document.getElementById('ptCustomCssToggle');
    customCssOpen = Boolean(expanded);
    if (ta) ta.classList.toggle('pt-css-collapsed', !customCssOpen);
    if (taWrap) taWrap.classList.toggle('pt-css-collapsed', !customCssOpen);
    if (btn && btn.dataset.sttgManaged) {
        btn.classList.toggle('is-open', customCssOpen);
        btn.setAttribute('aria-expanded', customCssOpen ? 'true' : 'false');
        btn.textContent = customCssOpen ? 'Свернуть редактор CSS' : formatCssSizeLabel(ta);
    }
}

function syncCustomCssSpoiler(themeName) {
    if (hasNativeLocalPotoskuemPatch()) return;

    const ta = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('customCSS'));
    const taWrap = document.getElementById('CustomCSS-textAreaBlock');
    const cssBlock = document.getElementById('CustomCSS-block');
    if (!ta || !taWrap || !cssBlock) return;

    const shouldCollapse = isSlopiAuthorTheme(themeName) || (ta.value && ta.value.length > 90000);
    let btn = document.getElementById('ptCustomCssToggle');

    if (!shouldCollapse) {
        if (btn && btn.dataset.sttgManaged) {
            customCssOpen = false;
            ta.classList.remove('pt-css-collapsed');
            taWrap.classList.remove('pt-css-collapsed');
            btn.hidden = true;
        }
        return;
    }

    if (!btn) {
        btn = document.createElement('button');
        btn.id = 'ptCustomCssToggle';
        btn.type = 'button';
        btn.className = 'pt-css-toggle sttg-css-spoiler-btn';
        btn.dataset.sttgManaged = '1';
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-controls', 'customCSS');
        btn.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();
            setCustomCssExpanded(!customCssOpen);
        });
        cssBlock.insertBefore(btn, taWrap);
    }

    btn.hidden = false;
    if (!customCssOpen) {
        setCustomCssExpanded(false);
    }
}

function syncLocalSplashAttribute(themeName) {
    const variant = detectPotoskuemVariant(themeName);
    const root = document.documentElement;
    if (variant) {
        if (root.getAttribute('data-pt-splash') !== variant) {
            root.setAttribute('data-pt-splash', variant);
        }
        try {
            localStorage.setItem('rt_pt_splash', variant);
            localStorage.setItem('rt_pt_red_splash', variant === 'red' ? '1' : '0');
        } catch {
            /* localStorage может быть недоступен в приватном окне */
        }
    } else if (!hasNativeLocalPotoskuemPatch()) {
        root.removeAttribute('data-pt-splash');
    }
}

/**
 * Показывает мягкую декларативную мини-заставку с окнами при переключении тем Слоппи на чистой ST
 * (без единой строчки чужого JS — только безопасные параметры заголовка и цвета акцента).
 * @param {{ title?: string, subtitle?: string, accentColor?: string }} splashInfo
 */
export function playDeclarativeThemeSplash(splashInfo) {
    if (typeof document === 'undefined' || !splashInfo) return;
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const prev = document.getElementById('sttgDeclarativeSplash');
    if (prev) prev.remove();

    const accent = sanitizeHexColor(splashInfo.accentColor, '#c93b3b');
    const title = String(splashInfo.title || 'ПОТОСКУЕМ?').slice(0, 48);
    const subtitle = String(splashInfo.subtitle || '').slice(0, 64);

    const el = document.createElement('div');
    el.id = 'sttgDeclarativeSplash';
    el.className = 'sttg-decl-splash';
    el.style.setProperty('--sttg-splash-accent', accent);

    const card = document.createElement('div');
    card.className = 'sttg-decl-splash-card';

    const windowsRow = document.createElement('div');
    windowsRow.className = 'sttg-decl-splash-windows';
    for (let i = 0; i < 6; i++) {
        const w = document.createElement('span');
        w.className = i === 1 || i === 4 ? 'sttg-win is-lit' : 'sttg-win';
        windowsRow.appendChild(w);
    }

    const h = document.createElement('div');
    h.className = 'sttg-decl-splash-title';
    h.textContent = title;

    card.appendChild(windowsRow);
    card.appendChild(h);

    if (subtitle) {
        const sub = document.createElement('div');
        sub.className = 'sttg-decl-splash-sub';
        sub.textContent = subtitle;
        card.appendChild(sub);
    }

    el.appendChild(card);
    document.body.appendChild(el);

    setTimeout(() => {
        el.classList.add('is-fading');
        setTimeout(() => el.remove(), 260);
    }, 520);
}

function startEditScrollAnchor(chatEl, mes, mode, savedBottom, savedTextH) {
    if (editAnchorStop) {
        editAnchorStop();
        editAnchorStop = null;
    }
    let active = true;
    let locked = false;
    const timers = [];

    const align = () => {
        if (!active || !mes.isConnected || !chatEl.isConnected) return;
        if (mode === 'open' && !locked) {
            const ta = /** @type {HTMLElement|null} */ (mes.querySelector('#curEditTextarea, .edit_textarea'));
            if (ta) {
                locked = true;
                const h = Math.max(64, Math.round(savedTextH || 96));
                ta.style.setProperty('field-sizing', 'fixed', 'important');
                ta.style.setProperty('height', `${h}px`, 'important');
                ta.style.setProperty('overflow-y', 'auto', 'important');
            }
        }
        const delta = mes.getBoundingClientRect().bottom - savedBottom;
        if (Math.abs(delta) > 0.5) {
            chatEl.scrollTop += delta;
        }
    };

    const mo = new MutationObserver(align);
    mo.observe(mes, { childList: true, subtree: true });
    requestAnimationFrame(align);
    timers.push(setTimeout(align, 24), setTimeout(align, 90), setTimeout(() => editAnchorStop && editAnchorStop(), 420));

    editAnchorStop = () => {
        if (!active) return;
        active = false;
        mo.disconnect();
        timers.forEach(t => clearTimeout(t));
    };
}

function syncPairedWallpaperForViewport(force = false) {
    const isMob = window.matchMedia('(max-width: 768px)').matches;
    if (!force && lastViewportMobile === isMob) return;
    lastViewportMobile = isMob;

    const ctx = getRuntimeContext();
    const themeName = readCurrentStThemeName();
    const pair = ctx.pairedBgMap && themeName ? ctx.pairedBgMap[themeName] : null;
    if (!pair || !ctx.onApplyBackground) return;

    const targetBg = isMob ? (pair.mobileName || pair.desktopName) : (pair.desktopName || pair.mobileName);
    if (targetBg) {
        ctx.onApplyBackground(targetBg);
    }
}

/**
 * Принудительно синхронизирует встроенные фичи под текущую тему ST.
 * @param {string} [explicitThemeName]
 */
export function syncSlopiThemeFeatures(explicitThemeName) {
    if (typeof document === 'undefined') return;
    const themeName = explicitThemeName || readCurrentStThemeName();
    syncLocalSplashAttribute(themeName);
    syncCollapsibleTopBar(themeName);
    syncCustomCssSpoiler(themeName);
}

/**
 * Инициализирует автоматическое сопровождение фирменных тем Слоппи.
 * @param {() => { activeThemeName: string, pairedBgMap: Record<string, { desktopName: string, mobileName: string }>, onApplyBackground?: (bgName: string) => void }} contextGetter
 */
export function initSlopiThemeFeatures(contextGetter) {
    getRuntimeContext = contextGetter;
    if (initialized || typeof document === 'undefined') {
        syncSlopiThemeFeatures();
        return;
    }
    initialized = true;

    document.addEventListener(
        'change',
        e => {
            const t = /** @type {HTMLElement|null} */ (e.target);
            if (t && t.id === 'themes') {
                // Сворачиваем #customCSS СИНХРОННО в capture-фазе ДО того, как jQuery.change() запишет в него 1.3 МБ CSS
                syncCustomCssSpoiler(/** @type {HTMLSelectElement} */ (t).value);
                setTimeout(() => syncSlopiThemeFeatures(/** @type {HTMLSelectElement} */ (t).value), 20);
            }
        },
        true
    );

    window.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || hasNativeLocalPotoskuemPatch()) return;
        const bar = document.getElementById('extensionTopBar');
        if (!bar || !bar.classList.contains('pt-etb-open')) return;
        if (document.querySelector('dialog.popup[open], .sttg-backdrop.is-open')) return;
        setTopBarOpen(
            bar,
            document.getElementById('ptTopBarToggle'),
            document.getElementById('ptTopBarToggleWrap'),
            false
        );
    });

    // Защита от прыжка скролла при редактировании длинных сообщений (если не перехвачено локальным патчем)
    document.addEventListener(
        'click',
        e => {
            if (hasNativeLocalPotoskuemPatch() && detectPotoskuemVariant(readCurrentStThemeName())) return;
            if (!isSlopiAuthorTheme(readCurrentStThemeName())) return;
            const target = e.target;
            if (!(target instanceof Element)) return;
            const editBtn = target.closest('.mes_edit');
            const doneBtn = !editBtn && target.closest('.mes_edit_done, .mes_edit_cancel');
            if (!editBtn && !doneBtn) return;
            const mes = (editBtn || doneBtn).closest('.mes');
            const chatEl = document.getElementById('chat');
            if (!mes || !chatEl) return;
            const mesText = mes.querySelector('.mes_text');
            startEditScrollAnchor(
                chatEl,
                mes,
                editBtn ? 'open' : 'close',
                mes.getBoundingClientRect().bottom,
                mesText ? mesText.getBoundingClientRect().height : 96
            );
        },
        true
    );

    const mq = window.matchMedia('(max-width: 768px)');
    lastViewportMobile = mq.matches;
    mq.addEventListener('change', () => syncPairedWallpaperForViewport(false));

    syncSlopiThemeFeatures();
}
