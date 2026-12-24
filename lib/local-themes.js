// Локальные темы пользователя (IndexedDB), 12 скетчевых дневниковых иконок и безопасный браузерный ZIP-читатель.
// Никаких внешних библиотек, eval или хранения тяжёлых картинок в settings.json SillyTavern.

import { sanitizeStThemeObject, sanitizeHexColor, sanitizeSlug } from './security.js';

const IDB_NAME = 'themateka_local_v1';
const IDB_STORE = 'themes';
const IDB_VERSION = 1;

export const SKETCH_DIARY_ICONS = [
    {
        id: 'moon',
        label: 'Луна',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23.5 6.5a11.5 11.5 0 1 0 6 19.5A9.5 9.5 0 1 1 23.5 6.5Z"/><path d="M26 9l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"/></svg>',
    },
    {
        id: 'fox',
        label: 'Лисичка',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 16L10.5 7l6 5h3l6-5L27 16c1.5 6-2.5 12-9 13-6.5-1-10.5-7-9-13Z"/><path d="M14 19h.2M22 19h.2"/><path d="M16.5 23l1.5 1.3 1.5-1.3"/></svg>',
    },
    {
        id: 'sparkle',
        label: 'Искорка',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 5c1 7 4 10 11 11-7 1-10 4-11 11-1-7-4-10-11-11 7-1 10-4 11-11Z"/><path d="M27.5 24.5l.6 1.9 1.9.6-1.9.6-.6 1.9-.6-1.9-1.9-.6 1.9-.6Z"/></svg>',
    },
    {
        id: 'coffee',
        label: 'Кружка',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 15h15v9a6 6 0 0 1-6 6h-3a6 6 0 0 1-6-6v-9Z"/><path d="M23 17h3a3 3 0 0 1 0 6h-3"/><path d="M12 10c0-1.6 1.5-2 1.5-3.5M17.5 10c0-1.6 1.5-2 1.5-3.5"/></svg>',
    },
    {
        id: 'cat',
        label: 'Котик',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 16L9.5 8l6 4h5l6-4 1 8c1 7.5-3.5 12-9.5 12S7.5 23.5 8.5 16Z"/><path d="M13.5 19.5c.4-.6 1.2-.6 1.6 0M20.9 19.5c.4-.6 1.2-.6 1.6 0"/><path d="M16.5 23.2c1 1 2 1 3 0M6 21l4 .5M6 24l4-.3M26 21.5l4-.5M26 23.7l4 .3"/></svg>',
    },
    {
        id: 'flower',
        label: 'Цветок',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="14" r="3.2"/><path d="M18 10.8c-2.5-4.5 2.5-4.5 0 0M21.2 14c4.5-2.5 4.5 2.5 0 0M18 17.2c2.5 4.5-2.5 4.5 0 0M14.8 14c-4.5 2.5-4.5-2.5 0 0"/><path d="M18 20v10M18 26c-3-1-4.5-2.5-5-4.5 2.8.2 4.5 1.5 5 4.5ZM18 25c3-1 4.5-2.5 5-4.5-2.8.2-4.5 1.5-5 4.5Z"/></svg>',
    },
    {
        id: 'book',
        label: 'Дневник',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 7.5h16a2.5 2.5 0 0 1 2.5 2.5v18.5H11A2.5 2.5 0 0 1 8.5 26V10a2.5 2.5 0 0 1 .5-2.5Z"/><path d="M12.5 7.5v21M16 14h7.5M16 18.5h6"/></svg>',
    },
    {
        id: 'candle',
        label: 'Свеча',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 5c2.4 3.2 3.2 5.2 1.8 7-.8 1-2.8 1-3.6 0C14.8 10.2 15.6 8.2 18 5Z"/><path d="M14 15.5h8V29h-8V15.5Z"/><path d="M11 29h14M18 12.6v2.9M14 19c1.5 1.2 2.5 0 4 1.3"/></svg>',
    },
    {
        id: 'butterfly',
        label: 'Бабочка',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 12v14"/><path d="M18 17c-5-7-12-5-11 2 .5 3.5 3.5 4.8 7 3.2-2.5 2.2-1.8 6.5 1.5 6.8 1.6.1 2.3-1.4 2.5-3"/><path d="M18 17c5-7 12-5 11 2-.5 3.5-3.5 4.8-7 3.2 2.5 2.2 1.8 6.5-1.5 6.8-1.6.1-2.3-1.4-2.5-3"/><path d="M16 9l2 3 2-3"/></svg>',
    },
    {
        id: 'heart',
        label: 'Сердечко',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 28.5C9.5 22.8 6 17.5 6.8 12.8 7.5 8.8 11.4 7 14.5 8.6c1.5.8 2.8 2.2 3.5 3.7.7-1.5 2-2.9 3.5-3.7 3.1-1.6 7 .2 7.7 4.2.8 4.7-2.7 10-11.2 15.7Z"/><path d="M11.5 13c.2-1.5 1.2-2.3 2.5-2.5"/></svg>',
    },
    {
        id: 'note',
        label: 'Нота',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 25V10.5l13-3V22"/><circle cx="11" cy="25.5" r="3.2"/><circle cx="24" cy="22.5" r="3.2"/><path d="M14 14.5l13-3"/></svg>',
    },
    {
        id: 'potion',
        label: 'Флакон',
        svg: '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 7h7M15.5 7v5.5L9.5 22a6 6 0 0 0 5.2 9h6.6a6 6 0 0 0 5.2-9l-6-9.5V7"/><path d="M11.5 22.5c3-1.2 5 1.2 7.5 0s4.2-1 5.5 0"/><circle cx="17" cy="26.5" r="1"/></svg>',
    },
];

const ICON_MAP = new Map(SKETCH_DIARY_ICONS.map(i => [i.id, i]));

export function getSketchDiaryIcon(id) {
    return ICON_MAP.get(id) || SKETCH_DIARY_ICONS[0];
}

export function renderSketchDiaryIconHtml(id, accent = '#f2a7bd', className = 'sttg-sketch-ico') {
    const icon = getSketchDiaryIcon(id);
    const safeColor = sanitizeHexColor(accent, '#f2a7bd');
    return `<span class="${className}" style="color:${safeColor};" title="${icon.label}" aria-hidden="true">${icon.svg}</span>`;
}

// ---------------------------------------------------------------------------
// IndexedDB хранилище локальных тем
// ---------------------------------------------------------------------------

function openDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB недоступен в этом браузере.'));
            return;
        }
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('Не удалось открыть локальную базу тем.'));
    });
}

function txDone(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Ошибка IndexedDB.'));
        tx.onabort = () => reject(tx.error || new Error('Транзакция IndexedDB отменена.'));
    });
}

export async function listLocalThemes() {
    try {
        const db = await openDb();
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const rows = await new Promise((resolve, reject) => {
            const r = store.getAll();
            r.onsuccess = () => resolve(Array.isArray(r.result) ? r.result : []);
            r.onerror = () => reject(r.error);
        });
        db.close();
        return rows.sort((a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0));
    } catch {
        return [];
    }
}

export async function saveLocalTheme(record) {
    const db = await openDb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(record);
    await txDone(tx);
    db.close();
    return record;
}

export async function deleteLocalTheme(id) {
    const db = await openDb();
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(String(id || ''));
    await txDone(tx);
    db.close();
}

export function dataUrlToBlob(dataUrl) {
    const s = String(dataUrl || '');
    const m = s.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    if (!m) throw new Error('Некорректный data URL изображения.');
    const mime = m[1] || 'image/jpeg';
    const isB64 = Boolean(m[2]);
    if (!isB64) {
        return new Blob([decodeURIComponent(m[3])], { type: mime });
    }
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
}

export async function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
        reader.readAsDataURL(blob);
    });
}

// ---------------------------------------------------------------------------
// Безопасный браузерный ZIP-читатель (только чтение STORE / DEFLATE, защита от Zip Slip и бомб)
// ---------------------------------------------------------------------------

const MAX_ZIP_ENTRIES = 64;
const MAX_ENTRY_BYTES = 12 * 1024 * 1024;
const MAX_TOTAL_BYTES = 36 * 1024 * 1024;

function readUint16LE(dv, off) {
    return dv.getUint16(off, true);
}
function readUint32LE(dv, off) {
    return dv.getUint32(off, true);
}

async function inflateRawBytes(compressed) {
    if (typeof DecompressionStream !== 'function') {
        throw new Error('Браузер не поддерживает распаковку deflate-архивов — загрузи .json файл напрямую.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(compressed);
    await writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    if (out.byteLength > MAX_ENTRY_BYTES) {
        throw new Error('Файл внутри ZIP слишком большой.');
    }
    return new Uint8Array(out);
}

function safeZipEntryName(rawName) {
    const norm = String(rawName || '').replace(/\\/g, '/').trim();
    if (!norm || norm.endsWith('/')) return '';
    if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return '';
    const parts = norm.split('/').filter(Boolean);
    if (parts.some(p => p === '..' || p === '.')) return '';
    return parts.join('/');
}

function mimeFromExt(name) {
    const low = name.toLowerCase();
    if (low.endsWith('.png')) return 'image/png';
    if (low.endsWith('.webp')) return 'image/webp';
    if (low.endsWith('.gif')) return 'image/gif';
    return 'image/jpeg';
}

export async function extractThemeFilesFromZip(file) {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);

    // Ищем EOCD (0x06054b50) с конца
    let eocd = -1;
    const minOff = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minOff; i--) {
        if (dv.getUint32(i, true) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error('Не похоже на корректный ZIP-архив.');

    const entryCount = readUint16LE(dv, eocd + 10);
    const cdOffset = readUint32LE(dv, eocd + 16);
    if (entryCount > MAX_ZIP_ENTRIES) {
        throw new Error(`Слишком много файлов в архиве (максимум ${MAX_ZIP_ENTRIES}).`);
    }

    const decoder = new TextDecoder('utf-8', { fatal: false });
    let off = cdOffset;
    let totalExtracted = 0;

    let stTheme = null;
    let stThemeFileName = '';
    let previewDataUrl = '';
    let wallpaperDesktopDataUrl = '';
    let wallpaperMobileDataUrl = '';

    for (let i = 0; i < entryCount; i++) {
        if (off + 46 > bytes.length || dv.getUint32(off, true) !== 0x02014b50) break;
        const method = readUint16LE(dv, off + 10);
        const compSize = readUint32LE(dv, off + 20);
        const uncompSize = readUint32LE(dv, off + 24);
        const nameLen = readUint16LE(dv, off + 28);
        const extraLen = readUint16LE(dv, off + 30);
        const commentLen = readUint16LE(dv, off + 32);
        const localOff = readUint32LE(dv, off + 42);
        const rawName = decoder.decode(bytes.subarray(off + 46, off + 46 + nameLen));
        off += 46 + nameLen + extraLen + commentLen;

        const cleanName = safeZipEntryName(rawName);
        if (!cleanName || cleanName.startsWith('__MACOSX/')) continue;
        if (uncompSize > MAX_ENTRY_BYTES || totalExtracted + uncompSize > MAX_TOTAL_BYTES) continue;
        if (localOff + 30 > bytes.length || dv.getUint32(localOff, true) !== 0x04034b50) continue;

        const lNameLen = readUint16LE(dv, localOff + 26);
        const lExtraLen = readUint16LE(dv, localOff + 28);
        const dataStart = localOff + 30 + lNameLen + lExtraLen;
        const compSlice = bytes.subarray(dataStart, dataStart + compSize);

        const low = cleanName.toLowerCase();
        const isJson = low.endsWith('.json');
        const isImg = /\.(jpe?g|png|webp|gif)$/i.test(low);
        if (!isJson && !isImg) continue;

        let extracted;
        if (method === 0) {
            extracted = compSlice;
        } else if (method === 8) {
            extracted = await inflateRawBytes(compSlice);
        } else {
            continue;
        }
        totalExtracted += extracted.byteLength;

        if (isJson && !stTheme) {
            try {
                const parsed = JSON.parse(decoder.decode(extracted).replace(/^\uFEFF/, ''));
                const { theme } = sanitizeStThemeObject(parsed, cleanName.replace(/\.json$/i, '').split('/').pop() || 'Моя тема');
                stTheme = theme;
                stThemeFileName = cleanName.split('/').pop() || cleanName;
            } catch {
                /* пропускаем служебный json */
            }
        } else if (isImg) {
            const url = await blobToDataUrl(new Blob([extracted], { type: mimeFromExt(low) }));
            if (/mobile|phone|тел|моб/i.test(low) && !wallpaperMobileDataUrl) {
                wallpaperMobileDataUrl = url;
            } else if (/preview|превью|screen|скрин/i.test(low) && !previewDataUrl) {
                previewDataUrl = url;
            } else if (/bg|wall|фон|обои/i.test(low) && !wallpaperDesktopDataUrl) {
                wallpaperDesktopDataUrl = url;
            } else if (!previewDataUrl) {
                previewDataUrl = url;
            } else if (!wallpaperDesktopDataUrl) {
                wallpaperDesktopDataUrl = url;
            }
        }
    }

    if (!stTheme) {
        throw new Error('Внутри ZIP-архива не найден файл темы (.json).');
    }

    return {
        stTheme,
        stThemeFileName,
        previewDataUrl,
        wallpaperDesktopDataUrl,
        wallpaperMobileDataUrl,
    };
}

export function buildLocalThemeId(title) {
    return `local-${sanitizeSlug(title, 'theme')}-${Date.now().toString(36).slice(-5)}`;
}
