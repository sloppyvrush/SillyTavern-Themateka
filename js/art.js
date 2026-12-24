// Слоты под PNG/WebP-арты (маскот, боковые картинки, фон, цельная заставка).
// Список готовых файлов лежит в ./art/manifest.json → { "files": { "mascot-hero": "mascot-hero.webp" } }.
// Пока файла нет в манифесте — слот остаётся пустым и показывается рисованная заглушка.

let manifest = {};

export function getTimeOfDaySlot(date = new Date()) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const h = d.getHours();
    if (h >= 5 && h <= 11) return 'morning';
    if (h >= 12 && h <= 17) return 'day';
    if (h >= 18 && h <= 22) return 'evening';
    return 'night';
}

export async function loadArt() {
    try {
        const resp = await fetch('./art/manifest.json', { cache: 'no-cache' });
        if (resp.ok) {
            const data = await resp.json();
            manifest = data && typeof data.files === 'object' && data.files ? data.files : {};
        }
    } catch {
        manifest = {};
    }
    applyArt(document);
    return manifest;
}

export function hasArt(key, files = manifest) {
    return Boolean(safeName(files?.[key]));
}

function safeName(name) {
    const s = String(name || '');
    return /^[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|avif)$/i.test(s) ? s : '';
}

export function artUrl(key, files = manifest) {
    const file = safeName(files?.[key]);
    return file ? `./art/${file}` : '';
}

export function resolveArtKeys(baseKey, { isMobile = false, mobileKey = '', altKeys = [], timeAware = false, date = new Date() } = {}) {
    const slot = timeAware ? getTimeOfDaySlot(date) : '';
    const out = [];
    const pushWithTime = key => {
        if (!key) return;
        if (slot) out.push(`${key}-${slot}`);
        out.push(key);
    };
    if (isMobile) pushWithTime(mobileKey);
    pushWithTime(baseKey);
    for (const k of altKeys) pushWithTime(k);
    return out;
}

export function resolveArtUrl(baseKey, opts = {}, files = manifest) {
    const keys = resolveArtKeys(baseKey, opts);
    for (const key of keys) {
        const url = artUrl(key, files);
        if (url) return url;
    }
    return '';
}

export function applySplashMoonArt(root = document, files = manifest) {
    if (!hasArt('mascot-moon-sleep', files)) return false;
    const moonUrl = artUrl('mascot-moon-sleep', files);
    if (!moonUrl) return false;
    let applied = false;
    root.querySelectorAll('.splash-fox').forEach(img => {
        if (img.__moonArtDone) return;
        img.__moonArtDone = true;
        const fallbackSrc = img.getAttribute('src') || '';
        const cradle = img.closest?.('.splash-cradle');
        img.decoding = 'async';
        cradle?.classList.add('has-moon-art');
        img.addEventListener?.(
            'error',
            () => {
                cradle?.classList.remove('has-moon-art');
                if (fallbackSrc) img.src = fallbackSrc;
            },
            { once: true }
        );
        img.src = moonUrl;
        applied = true;
    });
    return applied;
}

export function applyArt(root = document, date = new Date(), files = manifest) {
    const isMobile = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(max-width: 760px)').matches
        : false;
    root.querySelectorAll('img[data-art]').forEach(img => {
        if (img.__artDone) return;
        const timeAware = img.getAttribute('data-art-time') === '1';
        const altKeys = (img.getAttribute('data-art-alt') || '').split(/\s+/).filter(Boolean);
        // порядок: мобильный вариант → основной ключ → запасные ключи (data-art-alt);
        // при data-art-time="1" сначала пробуем `${key}-${slot}`, затем плавный фолбэк на `${key}`.
        const url = resolveArtUrl(
            img.getAttribute('data-art') || '',
            {
                isMobile,
                mobileKey: img.getAttribute('data-art-mobile') || '',
                altKeys,
                timeAware,
                date,
            },
            files
        );
        if (!url) return;
        img.__artDone = true;
        img.decoding = 'async';
        img.addEventListener?.(
            'load',
            () => {
                img.classList.add('art-ready');
                img.closest?.('[data-art-host]')?.classList.add('has-art');
            },
            { once: true }
        );
        img.src = url;
    });
    applySplashMoonArt(root, files);
}
