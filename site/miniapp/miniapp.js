// Тематека · страница Telegram Mini App («Поделиться темой»).
// Внутри Telegram отправляет source="miniapp" + подписанный initData (или токен #t=rt1.... с фолбэком на ?t=rt1....)
// без поля @ник и ведёт кнопку MainButton «Отправить». Вне Telegram автоматически переключается
// на source="site" с полем @ник для связи.

import { normalizeCatalog } from '../lib/security.js';
import { resolveCatalogCategories } from '../lib/catalog-core.js';
import { mountDoodles } from '../js/doodles.js';
import { loadSubmitConfig } from '../js/submit-config.js';
import { createSubmitDraft, extractMiniAppTokenFromLocation, mountSubmitForm, normalizeHex, parseMiniAppToken } from '../js/submit-form.js';

let toastTimer = 0;
function showToast(text) {
    const el = document.querySelector('[data-toast]');
    if (!el) return;
    el.textContent = String(text || '');
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), 3800);
}

function hexLuminance(hex) {
    const h = normalizeHex(hex);
    if (!h) return 0;
    const r = parseInt(h.slice(1, 3), 16) / 255;
    const g = parseInt(h.slice(3, 5), 16) / 255;
    const b = parseInt(h.slice(5, 7), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Применяет проверенные цвета Telegram.WebApp.themeParams поверх скетч-стиля. */
function applyTelegramTheme(tg) {
    const tp = tg?.themeParams;
    if (!tp || typeof tp !== 'object') return;
    const root = document.documentElement;
    const bg = normalizeHex(tp.bg_color);
    const secBg = normalizeHex(tp.secondary_bg_color);
    const text = normalizeHex(tp.text_color);
    const hint = normalizeHex(tp.hint_color);
    const btn = normalizeHex(tp.button_color);
    const btnText = normalizeHex(tp.button_text_color);
    const link = normalizeHex(tp.link_color) || normalizeHex(tp.accent_text_color);

    // Скетчбук рассчитан на ночной фон: тёмные цвета Telegram берём напрямую,
    // а в светлой теме Telegram оставляем ночной лист и подкрашиваем акценты.
    if (bg && hexLuminance(bg) < 0.32) {
        root.style.setProperty('--bg', bg);
        if (secBg && hexLuminance(secBg) < 0.4) root.style.setProperty('--paper', secBg);
        if (text && hexLuminance(text) > 0.55) root.style.setProperty('--pearl', text);
        if (hint) root.style.setProperty('--muted', hint);
    }
    if (btn) {
        root.style.setProperty('--rose', btn);
        root.style.setProperty('--rose-2', btn);
    }
    if (btnText) root.style.setProperty('--ink-dark', btnText);
    if (link) root.style.setProperty('--ice', link);

    try {
        const headerHex = bg && hexLuminance(bg) < 0.32 ? bg : '#160f19';
        tg.setHeaderColor?.(headerHex);
        tg.setBackgroundColor?.(headerHex);
    } catch {
        /* старые версии клиента */
    }
}

/** Синхронизирует CSS-переменную `--ma-vh` со стабильной высотой WebView Telegram. */
function syncViewportHeight(tg) {
    const raw = Number(tg?.viewportStableHeight || tg?.viewportHeight || 0);
    const vh = raw > 100 ? `${Math.round(raw)}px` : '100dvh';
    document.documentElement.style.setProperty('--ma-vh', vh);
}

async function boot() {
    // В Mini App оставляем только лёгкие дудлы в шапке (луна и звёздочка);
    // initSketches отключён, чтобы SVG-рамки не давали перерисовок и вылетов за край на iOS.
    mountDoodles(document);

    const params = new URLSearchParams(location.search);
    const extracted = extractMiniAppTokenFromLocation(location.hash, location.search);
    const t = extracted.token;
    let tokenPayload = null;
    if (t.startsWith('rt1.')) {
        const cleanUrl = `${location.pathname}${extracted.cleanSearch}${extracted.cleanHash}`;
        try {
            history.replaceState(null, '', cleanUrl);
        } catch {
            /* ок */
        }
        tokenPayload = parseMiniAppToken(t);
    }

    const tg = window.Telegram?.WebApp || null;
    const rawInitData = typeof tg?.initData === 'string' ? tg.initData.trim() : '';
    const effectiveInitData = rawInitData || (t.startsWith('rt1.') ? t : '');
    const inTelegram = Boolean(effectiveInitData);

    syncViewportHeight(tg);

    if (tg) {
        try {
            tg.ready?.();
            tg.expand?.();
            tg.disableVerticalSwipes?.();
        } catch {
            /* вне клиента Telegram */
        }
        applyTelegramTheme(tg);
        tg.onEvent?.('themeChanged', () => applyTelegramTheme(tg));
        tg.onEvent?.('viewportChanged', () => syncViewportHeight(tg));
    }

    const host = document.querySelector('[data-miniapp-form]');
    if (!host) return;

    const draft = createSubmitDraft();
    const rawUnsafe = tg?.initDataUnsafe?.user;
    const unsafeUser = rawUnsafe && (rawUnsafe.id || rawUnsafe.username || rawUnsafe.first_name) ? rawUnsafe : null;
    const tokenUser = tokenPayload ? { id: tokenPayload.uid, username: tokenPayload.un || '', first_name: tokenPayload.fn || '' } : null;
    const tgUser = inTelegram ? unsafeUser || tokenUser : null;
    if (tgUser && !draft.authorName) {
        draft.authorName = String(tgUser.first_name || tgUser.username || '').trim().slice(0, 64);
    }

    let form = null;
    let mainBtn =
        inTelegram &&
        tg?.MainButton &&
        tg.platform !== 'unknown' &&
        typeof tg.MainButton.setText === 'function' &&
        typeof tg.MainButton.show === 'function' &&
        typeof tg.MainButton.onClick === 'function'
            ? tg.MainButton
            : null;

    if (mainBtn) {
        try {
            mainBtn.setText('Отправить');
            mainBtn.show();
            mainBtn.onClick(() => {
                if (form?.state.done) tg?.close?.();
                else void form?.submit();
            });
        } catch {
            /* если MainButton недоступен — оставляем обычную кнопку «Отправить» видимой */
            mainBtn = null;
        }
    }

    let closingScheduled = false;
    let closingConfirmOn = false;
    let mainBtnFailed = false;
    function setClosingConfirmation(enabled) {
        if (!tg || closingConfirmOn === enabled) return;
        closingConfirmOn = enabled;
        try {
            if (enabled) tg.enableClosingConfirmation?.();
            else tg.disableClosingConfirmation?.();
        } catch {
            /* старые версии клиента */
        }
    }

    form = mountSubmitForm(host, {
        source: inTelegram ? 'miniapp' : 'site',
        initData: effectiveInitData,
        telegramUser: tgUser,
        draft,
        hideSubmitButton: Boolean(mainBtn),
        compactMobilePreview: true,
        notice: inTelegram
            ? ''
            : 'Мини-приложение открыто в браузере вне Telegram — внутри @SloppyHelper_bot автор подставляется автоматически без поля @ник, а здесь укажи @ник для связи.',
        notify: text => showToast(text),
        onDirtyChange: dirty => {
            setClosingConfirmation(Boolean(dirty) && !form?.state.done);
        },
        onState: st => {
            if (st.done) setClosingConfirmation(false);
            if (!mainBtn) return;
            try {
                if (st.done) {
                    mainBtn.hideProgress?.();
                    mainBtn.enable?.();
                    mainBtn.setText?.('Закрыть');
                    mainBtn.show?.();
                    if (!closingScheduled) {
                        closingScheduled = true;
                        setTimeout(() => {
                            try {
                                tg?.close?.();
                            } catch {
                                /* ок */
                            }
                        }, 1500);
                    }
                } else if (st.sending) {
                    mainBtn.setText?.(`Отправляю… ${Math.round((st.progress || 0) * 100)}%`);
                    mainBtn.disable?.();
                    mainBtn.showProgress?.(true);
                } else {
                    mainBtn.hideProgress?.();
                    mainBtn.enable?.();
                    mainBtn.setText?.('Отправить');
                    mainBtn.show?.();
                }
            } catch {
                /* если MainButton перестал отвечать — показываем обычную кнопку на странице */
                mainBtn = null;
                mainBtnFailed = true;
                form?.setHideSubmitButton(false);
            }
        },
    });
    if (mainBtnFailed) form.setHideSubmitButton(false);

    // Поддержка startapp=submit (?startapp=submit или tgWebAppStartParam=submit)
    const startParam = tg?.initDataUnsafe?.start_param || params.get('startapp') || params.get('tgWebAppStartParam') || '';
    if (startParam === 'submit') {
        host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    // Подтягиваем актуальные лимиты, URL и одобренные категории/цвета из /api/config и локального catalog.json
    loadSubmitConfig().then(cfg => form.setConfig(cfg));
    fetch('../catalog.json', { cache: 'no-cache' })
        .then(r => (r.ok ? r.json() : null))
        .then(raw => {
            if (!raw) return;
            const cat = normalizeCatalog(raw, '../', { allowLocalHttp: true });
            form.setCategories(resolveCatalogCategories(cat).categories);
            if (Array.isArray(cat.colors) && cat.colors.length) form.setColors(cat.colors);
        })
        .catch(() => {});
}

void boot();
