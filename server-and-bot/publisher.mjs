import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { GitHubMirrorClient, GitSshDeployClient } from './github-mirror.mjs';
import {
  DEFAULT_STYLE_CATEGORIES,
  isValidCategorySlug,
  isValidSlug,
  sanitizeSuggestedCategory,
  slugifyCategoryId,
} from './security.mjs';

/**
 * Простой внутрипроцессный мьютекс, чтобы два быстрых нажатия «Одобрить»
 * никогда не перезатёрли catalog.json параллельно.
 */
function createMutex() {
  let chain = Promise.resolve();
  return function withLock(task) {
    const result = chain.then(() => task());
    chain = result.catch(() => {});
    return result;
  };
}

/**
 * Атомарная запись файла в UTF-8 без BOM (или бинарного буфера) через временный файл + rename.
 */
export async function writeFileAtomic(targetPath, data) {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });
  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = path.join(dir, `.tmp-${process.pid}-${rand}-${path.basename(targetPath)}`);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  await fsp.writeFile(tmpPath, buf);
  await fsp.rename(tmpPath, targetPath);
}

/**
 * Вычисляет следующую версию каталога формата `YYYY.MM.DD-N`.
 */
export function nextCatalogVersion(prevVersion, now = new Date()) {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const prefix = `${yyyy}.${mm}.${dd}`;

  const prev = String(prevVersion || '').trim();
  if (prev.startsWith(`${prefix}-`)) {
    const seq = Number.parseInt(prev.slice(prefix.length + 1), 10);
    if (Number.isFinite(seq) && seq >= 1) {
      return `${prefix}-${seq + 1}`;
    }
  }
  return `${prefix}-1`;
}

/**
 * Объединяет 12 базовых категорий Тематеки с любыми динамическими категориями из `catalog.categories[]`.
 */
export function mergeKnownCategories(rawCategories = []) {
  const merged = DEFAULT_STYLE_CATEGORIES.map((c) => ({ id: c.id, label: c.label }));
  const seenIds = new Set(merged.map((c) => c.id));

  if (Array.isArray(rawCategories)) {
    for (const item of rawCategories) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim().toLowerCase();
      const label = sanitizeSuggestedCategory(String(item.label || ''));
      if (!isValidCategorySlug(id) || !label) continue;
      if (!seenIds.has(id)) {
        seenIds.add(id);
        merged.push({ id, label });
      }
    }
  }
  return merged;
}

function createEmptyCatalog(botUrl = '') {
  return {
    schemaVersion: 1,
    catalogVersion: '2026.01.01-0',
    updatedAt: new Date().toISOString(),
    botUrl,
    categories: mergeKnownCategories([]),
    authors: [],
    themes: [],
  };
}

/**
 * Встраивает или обновляет одобренную тему, автора и (при одобрении) новую категорию внутри `catalog.json`.
 */
export function mergeThemeIntoCatalog(
  existingCatalog,
  catalogEntry,
  { now = new Date(), botUrl = '', approvedCategoryLabel = '' } = {},
) {
  const base =
    existingCatalog && typeof existingCatalog === 'object' && !Array.isArray(existingCatalog)
      ? structuredClone(existingCatalog)
      : createEmptyCatalog(botUrl);

  const nowIso = now.toISOString();
  base.schemaVersion = base.schemaVersion || 1;
  base.catalogVersion = nextCatalogVersion(base.catalogVersion, now);
  base.updatedAt = nowIso;
  if (botUrl && !base.botUrl) {
    base.botUrl = botUrl;
  }

  base.categories = mergeKnownCategories(base.categories);
  if (!Array.isArray(base.authors)) base.authors = [];
  if (!Array.isArray(base.themes)) base.themes = [];

  const entry = structuredClone(catalogEntry);
  entry.publishedAt = nowIso;
  entry.isNew = true;
  if (entry.features && typeof entry.features === 'object') {
    delete entry.features.fpsRating;
  }
  if (!Array.isArray(entry.styles)) {
    entry.styles = ['art'];
  }

  // Если Слоппи нажала «✅ Одобрить + добавить категорию» — создаём безопасный slug, добавляем в catalog.categories[] и в theme.styles[]
  let addedCategory = null;
  const cleanSuggested = sanitizeSuggestedCategory(approvedCategoryLabel);
  if (cleanSuggested) {
    const byLabel = base.categories.find(
      (c) => c.label.toLowerCase() === cleanSuggested.toLowerCase(),
    );
    let catId = byLabel ? byLabel.id : slugifyCategoryId(cleanSuggested);
    const byId = base.categories.find((c) => c.id === catId);

    if (!byLabel && !byId) {
      addedCategory = { id: catId, label: cleanSuggested };
      base.categories.push(addedCategory);
    } else {
      const matched = byLabel || byId;
      catId = matched.id;
      addedCategory = { id: matched.id, label: matched.label };
    }

    if (!entry.styles.includes(catId)) {
      entry.styles.push(catId);
    }
  }

  // Обновляем или добавляем автора, сохраняя флаг verified: true, если автор уже верифицирован
  const authorIdx = base.authors.findIndex(
    (a) =>
      (a.id && a.id === entry.author.id) ||
      (a.handle && a.handle.toLowerCase() === entry.author.handle.toLowerCase()),
  );

  if (authorIdx >= 0) {
    const prevAuthor = base.authors[authorIdx];
    const verified = Boolean(prevAuthor.verified || entry.author.verified);
    const nextUrl = entry.author.url || prevAuthor.url || '';
    const nextChannelTitle = entry.author.url
      ? entry.author.channelTitle || prevAuthor.channelTitle || ''
      : prevAuthor.channelTitle || '';
    entry.author.verified = verified;
    if (nextUrl && !entry.author.url) {
      entry.author.url = nextUrl;
    }
    if (nextChannelTitle && !entry.author.channelTitle) {
      entry.author.channelTitle = nextChannelTitle;
    }
    base.authors[authorIdx] = {
      ...prevAuthor,
      id: prevAuthor.id || entry.author.id,
      name: entry.author.name || prevAuthor.name,
      handle: entry.author.handle || prevAuthor.handle,
      url: nextUrl,
      ...(nextChannelTitle ? { channelTitle: nextChannelTitle } : {}),
      verified,
    };
  } else {
    base.authors.push({
      id: entry.author.id,
      name: entry.author.name,
      handle: entry.author.handle,
      verified: Boolean(entry.author.verified),
      role: 'Автор темы',
      bio: '',
      url: entry.author.url || '',
      ...(entry.author.channelTitle ? { channelTitle: entry.author.channelTitle } : {}),
      accentColor: entry.palette?.[2] || entry.palette?.[0] || '#58b982',
      avatar: '',
    });
  }

  // Обновляем существующий slug или вставляем новую тему в начало витрины
  const existingIdx = base.themes.findIndex(
    (t) => t.slug === entry.slug || t.id === entry.id,
  );
  if (existingIdx >= 0) {
    base.themes[existingIdx] = {
      ...base.themes[existingIdx],
      ...entry,
    };
  } else {
    base.themes.unshift(entry);
  }

  return { updatedCatalog: base, publishedEntry: entry, addedCategory };
}

/**
 * Создаёт сервис публикации тем в 1 клик (Режим A: `vps`, Режим B: `github` / `vps+github`).
 */
export function createPublisher(
  config,
  { onCatalogUpdated = () => {}, githubClient = null, fetchImpl = globalThis.fetch } = {},
) {
  const withPublishLock = createMutex();
  const isGitMode = ['github', 'github_ssh', 'vps+github'].includes(config.storageMode);
  const useSshDeploy =
    config.storageMode === 'github_ssh' ||
    (isGitMode && !config.github?.token && Boolean(config.github?.deployKeyPath));

  const gh =
    githubClient ||
    (isGitMode
      ? useSshDeploy
        ? new GitSshDeployClient(config.github)
        : new GitHubMirrorClient(config.github, { fetchImpl })
      : null);

  const catalogCachePath = path.join(config.dataDir, 'catalog.cache.json');

  async function readJsonCatalogFile(filePath) {
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      return JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async function readLocalCatalog() {
    const catPath = path.join(config.siteDir, 'catalog.json');
    const parsed = await readJsonCatalogFile(catPath);
    return parsed || createEmptyCatalog(config.telegram?.botUrl || '');
  }

  async function readCachedOrSeedCatalog() {
    const cached = await readJsonCatalogFile(catalogCachePath).catch(() => null);
    if (cached) return cached;
    return readLocalCatalog();
  }

  async function saveCatalogCache(bufOrDoc) {
    const buf = Buffer.isBuffer(bufOrDoc)
      ? bufOrDoc
      : Buffer.from(`${JSON.stringify(bufOrDoc, null, 2)}\n`, 'utf8');
    await writeFileAtomic(catalogCachePath, buf);
  }

  async function getKnownCategories() {
    try {
      const cat = await readCachedOrSeedCatalog();
      return mergeKnownCategories(cat?.categories);
    } catch {
      return mergeKnownCategories([]);
    }
  }

  /**
   * Публикует проверенную заявку (`catalogEntry` + бинарные `assets`) согласно `STORAGE_MODE`.
   */
  async function publishApprovedTheme(
    { catalogEntry, assets, approvedCategoryLabel = '' },
    { now = new Date() } = {},
  ) {
    return withPublishLock(async () => {
      const slug = catalogEntry.slug;
      if (!isValidSlug(slug)) {
        throw new Error(`Небезопасный slug при публикации: "${slug}"`);
      }

      const writeToVps = config.storageMode === 'vps' || config.storageMode === 'vps+github';
      const writeToGithub = ['github', 'github_ssh', 'vps+github'].includes(config.storageMode);

      // Подготавливаем относительные пути и буферы всех файлов темы
      const assetFiles = [];
      if (!assets?.themeJson?.buffer) {
        throw new Error('Отсутствует буфер theme.json для публикации');
      }
      assetFiles.push({
        relSitePath: `themes/${slug}/theme.json`,
        buffer: assets.themeJson.buffer,
      });

      if (assets.previewDesktop?.buffer) {
        assetFiles.push({
          relSitePath: `themes/${slug}/${assets.previewDesktop.filename}`,
          buffer: assets.previewDesktop.buffer,
        });
      }
      if (assets.previewMobile?.buffer) {
        assetFiles.push({
          relSitePath: `themes/${slug}/${assets.previewMobile.filename}`,
          buffer: assets.previewMobile.buffer,
        });
      }
      if (assets.wallpaperDesktop?.buffer) {
        assetFiles.push({
          relSitePath: `themes/${slug}/${assets.wallpaperDesktop.filename}`,
          buffer: assets.wallpaperDesktop.buffer,
        });
      }
      if (assets.wallpaperMobile?.buffer) {
        assetFiles.push({
          relSitePath: `themes/${slug}/${assets.wallpaperMobile.filename}`,
          buffer: assets.wallpaperMobile.buffer,
        });
      }

      // 1. Читаем актуальный catalog.json (локальный на VPS или свежий из GitHub API с кэшем в data/)
      let currentCatalog;
      if (writeToVps) {
        currentCatalog = await readLocalCatalog();
      } else {
        const remoteCatalog = await gh.fetchRemoteCatalog();
        if (remoteCatalog) {
          await saveCatalogCache(remoteCatalog).catch(() => {});
          currentCatalog = remoteCatalog;
        } else {
          currentCatalog = await readCachedOrSeedCatalog();
        }
      }

      const { updatedCatalog, publishedEntry, addedCategory } = mergeThemeIntoCatalog(
        currentCatalog,
        catalogEntry,
        {
          now,
          botUrl: config.telegram?.botUrl || '',
          approvedCategoryLabel,
        },
      );

      // UTF-8 без BOM
      const catalogJsonBuf = Buffer.from(`${JSON.stringify(updatedCatalog, null, 2)}\n`, 'utf8');

      // 2. Режим A (VPS): атомарно записываем файлы в site/themes/<slug>/ и обновляем site/catalog.json
      if (writeToVps) {
        const themeDir = path.resolve(config.siteDir, 'themes', slug);
        const siteRoot = path.resolve(config.siteDir);
        if (!themeDir.startsWith(siteRoot + path.sep)) {
          throw new Error('Попытка записи за пределы SITE_DIR заблокирована');
        }

        for (const item of assetFiles) {
          const dest = path.resolve(config.siteDir, item.relSitePath);
          await writeFileAtomic(dest, item.buffer);
        }

        const catalogDest = path.resolve(config.siteDir, 'catalog.json');
        await writeFileAtomic(catalogDest, catalogJsonBuf);
        onCatalogUpdated(updatedCatalog);
      }

      // 3. Режим B (GitHub / VPS+GitHub зеркало): один атомарный коммит в GitHub-репозиторий
      let githubResult = null;
      if (writeToGithub) {
        const commitFiles = [
          ...assetFiles,
          { relSitePath: 'catalog.json', buffer: catalogJsonBuf },
        ];
        const commitMsg = `feat(catalog): publish "${publishedEntry.title}" by ${publishedEntry.author.handle} (${updatedCatalog.catalogVersion})`;
        githubResult = await gh.commitSiteFilesAtomically(commitFiles, commitMsg);
        await saveCatalogCache(catalogJsonBuf);
        if (!writeToVps) {
          onCatalogUpdated(updatedCatalog);
        }
      }

      return {
        slug,
        catalogVersion: updatedCatalog.catalogVersion,
        publishedAt: publishedEntry.publishedAt,
        publishedEntry,
        addedCategory,
        themeUrl: `${config.publicBaseUrl}/?theme=${encodeURIComponent(slug)}`,
        catalogUrl: `${config.publicBaseUrl}/catalog.json`,
        vpsWritten: writeToVps,
        githubCommit: githubResult,
      };
    });
  }

  return {
    publishApprovedTheme,
    getKnownCategories,
    readLocalCatalog,
    readCachedOrSeedCatalog,
    catalogCachePath,
  };
}
