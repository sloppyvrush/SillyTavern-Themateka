// Автономная веб-витрина тем SillyTavern (готова для GitHub Pages и VPS).
// Читает тот же ./catalog.json и использует общее безопасное ядро ./lib/catalog-core.js + ./lib/security.js.

import { escapeHtml, normalizeCatalog, sanitizeStThemeObject } from './lib/security.js';
import {
    STYLE_LABELS,
    createDefaultFilters,
    resolveCatalogCategories,
    deriveCreatorAuthorFields,
    renderCreatorChannelLinkHtml,
    filterAndSortThemes,
    groupThemesIntoCards,
    buildCreatorThemePack,
    renderThemeCardHtml,
    renderFullShowcaseHtml,
} from './lib/catalog-core.js';

const STORAGE_KEY = 'sttg_web_state_v1';
const mount = document.getElementById('sttgWebApp');

function loadSavedWebPrefs() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return {};
        return JSON.parse(raw) || {};
    } catch {
        return {};
    }
}

const saved = loadSavedWebPrefs();

let catalogData = null;

const state = {
    mode: 'web',
    skin: saved.skin === 'bloom' ? 'bloom' : 'dark',
    activeTab: 'showcase',
    sourcePanelOpen: false,
    detailThemeId: '',
    detailFrame: 'desktop',
    installWallpapers: true,
    filters: createDefaultFilters(),
    selectedVariantBySeries: {},
    cardFrameMap: {},
    activeStThemeName: '',
    installedMap: {},
    seenIds: new Set(Array.isArray(saved.seenIds) ? saved.seenIds : []),
    subscribedAuthors: new Set(Array.isArray(saved.subscribedAuthors) ? saved.subscribedAuthors : ['slopi']),
    settings: {},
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

function persistWebPrefs() {
    document.documentElement.setAttribute('data-page-skin', state.skin);
    try {
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                skin: state.skin,
                seenIds: Array.from(state.seenIds),
                subscribedAuthors: Array.from(state.subscribedAuthors),
            })
        );
    } catch {
        /* приватный режим */
    }
}

function setStatus(text, kind = 'info') {
    state.statusBanner = text ? { text, kind } : null;
    renderApp();
    if (text) {
        setTimeout(() => {
            if (state.statusBanner && state.statusBanner.text === text) {
                state.statusBanner = null;
                renderApp();
            }
        }, 5000);
    }
}

function renderApp() {
    if (!mount) return;
    document.documentElement.setAttribute('data-page-skin', state.skin);
    const cat = catalogData || { title: 'Тематека · Themateka', authors: [], themes: [] };
    mount.innerHTML = renderFullShowcaseHtml(cat, state);
}

function renderCardsOnlyOnSearch() {
    if (!mount || !catalogData) return;
    const grid = mount.querySelector('.sttg-cards-grid, .sttg-empty-box');
    if (!grid) {
        renderApp();
        return;
    }
    const isWhatsNew = state.activeTab === 'whatsnew';
    const { styleLabels } = resolveCatalogCategories(catalogData);
    const filtered = filterAndSortThemes(catalogData.themes, state.filters, { onlyNew: isWhatsNew, styleLabels });
    const cards = groupThemesIntoCards(filtered, {
        allCatalogThemes: catalogData.themes,
        expandSeries: state.filters.expandSeries,
        activeColor: state.filters.color,
        selectedVariantBySeries: state.selectedVariantBySeries,
    });

    const wrapper = document.createElement('div');
    wrapper.innerHTML =
        cards.length > 0
            ? `<div class="sttg-cards-grid">${cards.map(c => renderThemeCardHtml(c, state, styleLabels)).join('')}</div>`
            : `<div class="sttg-empty-box">
                <div class="sttg-empty-icon">🔍</div>
                <h3>Ничего не нашлось под запрос</h3>
                <button type="button" class="sttg-btn sttg-btn-primary" data-sttg-act="reset-filters">Сбросить фильтры</button>
               </div>`;
    if (wrapper.firstElementChild) {
        grid.replaceWith(wrapper.firstElementChild);
    }
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Ошибка чтения файла.'));
        reader.readAsDataURL(file);
    });
}

mount?.addEventListener('click', e => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    const extLink = target.closest('a[data-sttg-external-link], a.sttg-tgk-link');
    if (extLink) {
        e.stopPropagation();
        return;
    }

    if (target.matches('[data-sttg-act="close-detail-backdrop"]')) {
        state.detailThemeId = '';
        renderApp();
        return;
    }

    const actEl = target.closest('[data-sttg-act]');
    if (!actEl) return;
    const act = actEl.getAttribute('data-sttg-act');

    switch (act) {
        case 'set-skin':
            state.skin = actEl.getAttribute('data-skin') === 'bloom' ? 'bloom' : 'dark';
            persistWebPrefs();
            renderApp();
            break;
        case 'switch-tab':
            state.activeTab = actEl.getAttribute('data-tab') || 'showcase';
            state.detailThemeId = '';
            renderApp();
            break;
        case 'mark-all-read':
            (catalogData?.themes || []).forEach(t => {
                if (t.isNew) state.seenIds.add(t.id);
            });
            persistWebPrefs();
            renderApp();
            break;
        case 'clear-search':
            state.filters.query = '';
            renderApp();
            break;
        case 'set-color':
            state.filters.color = actEl.getAttribute('data-color') || 'all';
            renderApp();
            break;
        case 'set-style':
            state.filters.style = actEl.getAttribute('data-style') || 'all';
            renderApp();
            break;
        case 'set-anim': {
            const val = actEl.getAttribute('data-anim') || 'all';
            state.filters.animMode = state.filters.animMode === val ? 'all' : val;
            renderApp();
            break;
        }
        case 'toggle-splash':
            state.filters.onlySplash = !state.filters.onlySplash;
            renderApp();
            break;
        case 'toggle-mobile':
            state.filters.onlyMobile = !state.filters.onlyMobile;
            renderApp();
            break;
        case 'toggle-expand-series':
            state.filters.expandSeries = !state.filters.expandSeries;
            renderApp();
            break;
        case 'reset-filters':
            state.filters = createDefaultFilters();
            renderApp();
            break;
        case 'clear-author':
            state.filters.authorId = 'all';
            renderApp();
            break;
        case 'filter-author':
            state.filters.authorId = actEl.getAttribute('data-author-id') || 'all';
            state.activeTab = 'showcase';
            state.detailThemeId = '';
            renderApp();
            break;
        case 'toggle-sub-author': {
            const aid = actEl.getAttribute('data-author-id') || '';
            if (aid) {
                if (state.subscribedAuthors.has(aid)) state.subscribedAuthors.delete(aid);
                else state.subscribedAuthors.add(aid);
                persistWebPrefs();
                renderApp();
            }
            break;
        }
        case 'pick-variant': {
            const sid = actEl.getAttribute('data-series-id') || '';
            const tid = actEl.getAttribute('data-theme-id') || '';
            if (sid && tid) {
                state.selectedVariantBySeries[sid] = tid;
                renderApp();
            }
            break;
        }
        case 'set-frame': {
            const ck = actEl.getAttribute('data-card-key') || '';
            const fr = actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop';
            if (ck) {
                state.cardFrameMap[ck] = fr;
                renderApp();
            }
            break;
        }
        case 'open-detail': {
            const tid = actEl.getAttribute('data-theme-id') || '';
            if (tid) {
                state.detailThemeId = tid;
                state.seenIds.add(tid);
                persistWebPrefs();
                renderApp();
            }
            break;
        }
        case 'close-detail':
            state.detailThemeId = '';
            renderApp();
            break;
        case 'set-detail-frame':
            state.detailFrame = actEl.getAttribute('data-frame') === 'mobile' ? 'mobile' : 'desktop';
            renderApp();
            break;
        case 'toggle-draft-color': {
            const col = actEl.getAttribute('data-color') || '';
            const arr = state.submitDraft.colors;
            const i = arr.indexOf(col);
            if (i >= 0 && arr.length > 1) arr.splice(i, 1);
            else if (i < 0 && col) arr.push(col);
            renderApp();
            break;
        }
        case 'toggle-draft-style': {
            const st = actEl.getAttribute('data-style') || '';
            const arr = state.submitDraft.styles;
            const i = arr.indexOf(st);
            if (i >= 0 && arr.length > 1) arr.splice(i, 1);
            else if (i < 0 && st) arr.push(st);
            renderApp();
            break;
        }
        case 'toggle-draft-bool': {
            const f = actEl.getAttribute('data-field');
            if (f === 'animated' || f === 'minimalism') {
                state.submitDraft[f] = !state.submitDraft[f];
                renderApp();
            }
            break;
        }
        case 'set-draft-static':
            state.submitDraft.animated = false;
            renderApp();
            break;
        case 'export-theme-pack': {
            if (!state.submitDraft.stTheme) {
                setStatus('Сначала загрузи .json файл своей темы SillyTavern!', 'error');
                break;
            }
            const { pack } = buildCreatorThemePack(state.submitDraft);
            const blob = new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${pack.meta.slug}-theme-pack.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
            setStatus(`Пакет ${pack.meta.slug}-theme-pack.json готов к отправке в Telegram-бота!`, 'success');
            break;
        }
    }
});

mount?.addEventListener('input', e => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === 'sttgSearchInput' && target instanceof HTMLInputElement) {
        state.filters.query = target.value;
        renderCardsOnlyOnSearch();
        return;
    }
    const df = target.getAttribute('data-sttg-draft');
    if (df && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
        state.submitDraft[df] = target.value;
        const draft = state.submitDraft;
        const titleEl = mount.querySelector('.sttg-submit-preview-col .sttg-card-title');
        const descEl = mount.querySelector('.sttg-submit-preview-col .sttg-card-desc');
        const authorGroupEl = mount.querySelector('.sttg-submit-preview-col [data-sttg-live-author-group]');
        const tagsEl = mount.querySelector('.sttg-submit-preview-col [data-sttg-live-tags]');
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
});

mount?.addEventListener('change', async e => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.matches('[data-sttg-act="change-sort"]') && target instanceof HTMLSelectElement) {
        state.filters.sortBy = target.value;
        renderApp();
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
                state.submitDraft.stTheme = theme;
                if (!state.submitDraft.title) state.submitDraft.title = theme.name;
                state.submitDraft.stThemeLoadedLabel = `✓ Загружен ${file.name}`;
            } else if (fileKind === 'preview-desktop') {
                state.submitDraft.previewDesktopDataUrl = await readFileAsDataUrl(file);
            } else if (fileKind === 'preview-mobile') {
                state.submitDraft.previewMobileDataUrl = await readFileAsDataUrl(file);
            } else if (fileKind === 'wallpaper-desktop') {
                state.submitDraft.wallpaperDesktop = { name: file.name, dataUrl: await readFileAsDataUrl(file) };
            } else if (fileKind === 'wallpaper-mobile') {
                state.submitDraft.wallpaperMobile = { name: file.name, dataUrl: await readFileAsDataUrl(file) };
            }
            renderApp();
        } catch (err) {
            setStatus(`Ошибка чтения файла: ${err?.message || err}`, 'error');
        } finally {
            target.value = '';
        }
    }
});

window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && state.detailThemeId) {
        state.detailThemeId = '';
        renderApp();
    }
});

async function boot() {
    persistWebPrefs();
    renderApp();
    try {
        const resp = await fetch('./catalog.json', { cache: 'no-cache' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const raw = await resp.json();
        catalogData = normalizeCatalog(raw, './', { allowLocalHttp: true });
        renderApp();
    } catch (err) {
        setStatus(`Не удалось загрузить catalog.json: ${err?.message || err}`, 'error');
    }
}

void boot();
