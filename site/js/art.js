// Слоты под PNG/WebP-арты (маскот, боковые картинки, фон).
// Список готовых файлов лежит в ./art/manifest.json → { "files": { "mascot-hero": "mascot-hero.webp" } }.
// Пока файла нет в манифесте — слот остаётся пустым и показывается рисованная заглушка.

let manifest = {};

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

export function hasArt(key) {
    return Boolean(manifest[key]);
}

function safeName(name) {
    const s = String(name || '');
    return /^[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|avif)$/i.test(s) ? s : '';
}

export function artUrl(key) {
    const file = safeName(manifest[key]);
    return file ? `./art/${file}` : '';
}

export function applyArt(root = document) {
    root.querySelectorAll('img[data-art]').forEach(img => {
        if (img.__artDone) return;
        const isMobile = window.matchMedia('(max-width: 760px)').matches;
        // порядок: мобильный вариант → основной ключ → запасные ключи через пробел (data-art-alt)
        const keys = [isMobile ? img.getAttribute('data-art-mobile') : '', img.getAttribute('data-art'), ...(img.getAttribute('data-art-alt') || '').split(/\s+/)].filter(Boolean);
        const url = keys.map(artUrl).find(Boolean) || '';
        if (!url) return;
        img.__artDone = true;
        img.decoding = 'async';
        img.addEventListener(
            'load',
            () => {
                img.classList.add('art-ready');
                img.closest('[data-art-host]')?.classList.add('has-art');
            },
            { once: true }
        );
        img.src = url;
    });
}
