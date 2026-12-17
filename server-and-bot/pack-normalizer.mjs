import path from 'node:path';
import {
  ALLOWED_COLORS,
  ALLOWED_STYLES,
  auditStThemeObject,
  decodeSafeImageDataUrl,
  isValidCategorySlug,
  isValidHexColor,
  isValidSlug,
  normalizeAuthorChannel,
  parseSafeJsonBuffer,
  sanitizeCapabilities,
  sanitizeSuggestedCategory,
  slugify,
  validateImageBuffer,
} from './security.mjs';
import { extractSafeZip } from './zip-reader.mjs';

/**
 * Пытается автоматически извлечь 5 цветов палитры из JSON темы SillyTavern,
 * если креатор не задал массив palette вручную.
 */
export function extractPaletteFromStTheme(stTheme) {
  const candidates = [
    stTheme?.chat_tint_color,
    stTheme?.user_mes_blur_tint_color,
    stTheme?.bot_mes_blur_tint_color,
    stTheme?.main_text_color,
    stTheme?.italics_text_color,
    stTheme?.quote_text_color,
    stTheme?.border_color,
    stTheme?.blur_tint_color,
  ];

  const hexes = [];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (isValidHexColor(trimmed)) {
      const norm = trimmed.slice(0, 7).toLowerCase();
      if (!hexes.includes(norm)) hexes.push(norm);
    } else {
      const rgbaMatch = trimmed.match(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
      if (rgbaMatch) {
        const toHex = (n) => Math.min(255, Math.max(0, Number(n))).toString(16).padStart(2, '0');
        const hex = `#${toHex(rgbaMatch[1])}${toHex(rgbaMatch[2])}${toHex(rgbaMatch[3])}`;
        if (!hexes.includes(hex)) hexes.push(hex);
      }
    }
    if (hexes.length >= 5) break;
  }

  const defaults = ['#16161a', '#242629', '#c84b4b', '#e4e4e7', '#94a1b2'];
  for (const d of defaults) {
    if (hexes.length >= 5) break;
    if (!hexes.includes(d)) hexes.push(d);
  }
  return hexes.slice(0, 5);
}

/**
 * Нормализует и проверяет метаданные, JSON темы, превью и обои в единый пакет заявки.
 */
export function normalizeAndValidateSubmission(
  {
    meta = {},
    stTheme,
    stThemeRawBytes = 0,
    previewDesktopBuf = null,
    previewMobileBuf = null,
    wallpaperDesktopBuf = null,
    wallpaperMobileBuf = null,
    submitterTelegram = null,
    allowOwnerCapabilities = false,
    extraAllowedStyles = null,
  },
  limits = {},
) {
  const maxThemeJsonBytes = limits.maxThemeJsonBytes || 5 * 1024 * 1024;
  const maxPreviewBytes = limits.maxPreviewBytes || 5 * 1024 * 1024;
  const maxWallpaperBytes = limits.maxWallpaperBytes || 12 * 1024 * 1024;
  const maxPackBytes = limits.maxPackBytes || 25 * 1024 * 1024;

  const errors = [];
  const warnings = [];

  // 1. Проверка объекта темы SillyTavern
  const stAudit = auditStThemeObject(stTheme);
  errors.push(...stAudit.errors);
  warnings.push(...stAudit.warnings);

  const cleanStThemeText = stTheme ? `${JSON.stringify(stTheme, null, 2)}\n` : '';
  const themeJsonBuf = Buffer.from(cleanStThemeText, 'utf8');
  if (Math.max(stThemeRawBytes, themeJsonBuf.length) > maxThemeJsonBytes) {
    errors.push(
      `JSON темы превышает лимит ${(maxThemeJsonBytes / 1024 / 1024).toFixed(1)} МБ`,
    );
  }

  // 2. Название и slug
  const title = String(meta.title || stTheme?.name || '').trim().slice(0, 100);
  if (!title) {
    errors.push('Не указано название темы (`title`)');
  }

  const requestedSlug = meta.slug ? String(meta.slug).trim().toLowerCase() : slugify(title);
  const slug = isValidSlug(requestedSlug) ? requestedSlug : slugify(title);
  if (!isValidSlug(slug)) {
    errors.push('Не удалось сформировать корректный латинский `slug` темы (2–63 символа)');
  }

  // 3. Автор
  const rawHandle = String(
    meta.author?.handle || meta.authorHandle || (submitterTelegram?.username ? `@${submitterTelegram.username}` : ''),
  )
    .trim()
    .slice(0, 50);
  const handle = rawHandle
    ? rawHandle.startsWith('@')
      ? rawHandle
      : `@${rawHandle}`
    : '@guest_creator';
  const authorName = String(
    meta.author?.name || meta.authorName || submitterTelegram?.firstName || handle.replace(/^@/, ''),
  )
    .trim()
    .slice(0, 60);
  const authorId = slugify(handle.replace(/^@/, '') || authorName, 'creator');
  const rawAuthorUrl =
    meta.author?.url ?? meta.authorUrl ?? meta.author?.channel ?? meta.authorChannel ?? '';
  const rawChannelTitle = meta.author?.channelTitle ?? meta.authorChannelTitle ?? '';
  const channelNorm = normalizeAuthorChannel(
    typeof rawAuthorUrl === 'string' ? rawAuthorUrl : '',
    typeof rawChannelTitle === 'string' ? rawChannelTitle : '',
  );
  const authorUrl = channelNorm.ok ? channelNorm.url : '';
  const authorChannelTitle = channelNorm.ok && channelNorm.url ? channelNorm.channelTitle : '';

  // 4. Стили, предложенная категория, цвета, палитра, теги
  const allowedStyleSet = new Set(ALLOWED_STYLES);
  if (extraAllowedStyles) {
    for (const item of extraAllowedStyles) {
      const id = typeof item === 'string' ? item.trim().toLowerCase() : String(item?.id || '').trim().toLowerCase();
      if (isValidCategorySlug(id)) {
        allowedStyleSet.add(id);
      }
    }
  }

  const styles = Array.isArray(meta.styles)
    ? [...new Set(meta.styles.map((s) => String(s).trim().toLowerCase()).filter((s) => allowedStyleSet.has(s)))]
    : [];
  if (meta.features?.minimalism && !styles.includes('minimalism')) {
    styles.push('minimalism');
  }
  if (styles.length === 0) {
    styles.push('art');
  }

  const suggestedCategory = sanitizeSuggestedCategory(meta.suggestedCategory || '');

  const colors = Array.isArray(meta.colors)
    ? [...new Set(meta.colors.map((c) => String(c).trim().toLowerCase()).filter((c) => ALLOWED_COLORS.has(c)))]
    : [];
  if (colors.length === 0) {
    colors.push('dark');
  }

  const rawPalette = Array.isArray(meta.palette)
    ? meta.palette.map((p) => String(p).trim()).filter((p) => isValidHexColor(p))
    : [];
  const palette = rawPalette.length >= 3 ? rawPalette.slice(0, 5) : extractPaletteFromStTheme(stTheme);

  const tags = Array.isArray(meta.tags)
    ? [...new Set(meta.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean))].slice(0, 10)
    : [];

  // 5. Серия (опционально)
  let series = null;
  if (meta.series && typeof meta.series === 'object' && meta.series.title) {
    const sTitle = String(meta.series.title).trim().slice(0, 90);
    const sId = isValidSlug(meta.series.id) ? meta.series.id : slugify(sTitle, 'series');
    series = {
      id: sId,
      title: sTitle,
      variantLabel: String(meta.series.variantLabel || title).trim().slice(0, 40),
      variantColor: isValidHexColor(meta.series.variantColor)
        ? meta.series.variantColor.trim()
        : palette[2] || palette[0] || '#c84b4b',
      order: Number.isFinite(Number(meta.series.order)) ? Number(meta.series.order) : 1,
    };
  }

  // 6. Спец-скрипты и заставки встроены в само расширение ТОЛЬКО для авторских тем Слоппи.
  // Для гостевых креаторов любые поля capabilities игнорируются/обнуляются (никаких чужих скриптов и модулей).
  let capabilities = {
    collapsibleTopBar: false,
    loadingSplash: false,
    customCssSpoiler: false,
    editScrollLock: false,
    pairedWallpapers: false,
  };
  if (allowOwnerCapabilities && meta.capabilities) {
    const capsResult = sanitizeCapabilities(meta.capabilities);
    if (!capsResult.ok) {
      errors.push(...capsResult.errors);
    } else if (capsResult.capabilities) {
      capabilities = capsResult.capabilities;
    }
  }

  // 7. Проверка картинок по магическим байтам
  const assets = {
    themeJson: { buffer: themeJsonBuf, ext: 'json', filename: 'theme.json' },
    previewDesktop: null,
    previewMobile: null,
    wallpaperDesktop: null,
    wallpaperMobile: null,
  };

  if (previewDesktopBuf) {
    const check = validateImageBuffer(previewDesktopBuf, {
      maxBytes: maxPreviewBytes,
      label: 'Превью ПК',
    });
    if (!check.ok) errors.push(check.error);
    else {
      assets.previewDesktop = {
        buffer: previewDesktopBuf,
        ext: check.ext,
        mime: check.mime,
        filename: `preview-desktop.${check.ext}`,
      };
    }
  }

  if (previewMobileBuf) {
    const check = validateImageBuffer(previewMobileBuf, {
      maxBytes: maxPreviewBytes,
      label: 'Превью телефона',
    });
    if (!check.ok) errors.push(check.error);
    else {
      assets.previewMobile = {
        buffer: previewMobileBuf,
        ext: check.ext,
        mime: check.mime,
        filename: `preview-mobile.${check.ext}`,
      };
    }
  }

  if (wallpaperDesktopBuf) {
    const check = validateImageBuffer(wallpaperDesktopBuf, {
      maxBytes: maxWallpaperBytes,
      label: 'Обои ПК',
    });
    if (!check.ok) errors.push(check.error);
    else {
      assets.wallpaperDesktop = {
        buffer: wallpaperDesktopBuf,
        ext: check.ext,
        mime: check.mime,
        filename: `bg-desktop.${check.ext}`,
      };
    }
  }

  if (wallpaperMobileBuf) {
    const check = validateImageBuffer(wallpaperMobileBuf, {
      maxBytes: maxWallpaperBytes,
      label: 'Обои телефона',
    });
    if (!check.ok) errors.push(check.error);
    else {
      assets.wallpaperMobile = {
        buffer: wallpaperMobileBuf,
        ext: check.ext,
        mime: check.mime,
        filename: `bg-mobile.${check.ext}`,
      };
    }
  }

  // Обои гостевых тем сохраняются как чистые статические файлы (wallpaperDesktop / wallpaperMobile) без спец-скриптов Слоппи
  if (allowOwnerCapabilities && (assets.wallpaperDesktop || assets.wallpaperMobile) && !capabilities.pairedWallpapers) {
    capabilities.pairedWallpapers = {
      enabled: true,
      desktopName: `${slug}-desktop`,
      mobileName: `${slug}-mobile`,
    };
  }

  const totalSizeBytes =
    themeJsonBuf.length +
    (assets.previewDesktop?.buffer.length || 0) +
    (assets.previewMobile?.buffer.length || 0) +
    (assets.wallpaperDesktop?.buffer.length || 0) +
    (assets.wallpaperMobile?.buffer.length || 0);

  if (totalSizeBytes > maxPackBytes) {
    errors.push(
      `Суммарный размер пакета превышает ${(maxPackBytes / 1024 / 1024).toFixed(1)} МБ`,
    );
  }

  const animated = Boolean(meta.features?.animated);
  const minimalism = Boolean(meta.features?.minimalism || styles.includes('minimalism'));
  const hasSplash = allowOwnerCapabilities
    ? Boolean(meta.features?.hasSplash || capabilities.loadingSplash)
    : false;
  const hasMobile = Boolean(
    meta.features?.hasMobile ?? (assets.previewMobile || assets.wallpaperMobile),
  );

  const version = /^\d+\.\d+(?:\.\d+)?$/.test(String(meta.version || '').trim())
    ? String(meta.version).trim()
    : '1.0.0';

  const catalogEntry = {
    id: slug,
    slug,
    title,
    stThemeName: String(stTheme?.name || title).trim().slice(0, 120),
    description: String(meta.description || '').trim().slice(0, 400),
    version,
    publishedAt: null, // Заполняется в момент нажатия «Одобрить»
    isNew: true,
    author: {
      id: authorId,
      name: authorName,
      handle,
      url: authorUrl,
      ...(authorChannelTitle ? { channelTitle: authorChannelTitle } : {}),
      verified: false,
    },
    series,
    styles,
    colors,
    palette,
    tags,
    features: {
      animated,
      minimalism,
      hasSplash,
      hasMobile,
    },
    capabilities,
    files: {
      themeJson: `themes/${slug}/theme.json`,
      previewDesktop: assets.previewDesktop
        ? `themes/${slug}/${assets.previewDesktop.filename}`
        : '',
      previewMobile: assets.previewMobile
        ? `themes/${slug}/${assets.previewMobile.filename}`
        : '',
      wallpaperDesktop: assets.wallpaperDesktop
        ? `themes/${slug}/${assets.wallpaperDesktop.filename}`
        : '',
      wallpaperMobile: assets.wallpaperMobile
        ? `themes/${slug}/${assets.wallpaperMobile.filename}`
        : '',
      sizeBytes: totalSizeBytes,
    },
  };

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    catalogEntry,
    assets,
    suggestedCategory,
    securitySummary: {
      bomClean: true,
      jsonValid: errors.length === 0,
      cssLengthBytes: stAudit.cssStats?.length || 0,
      cssUrlCount: stAudit.cssStats?.urlCount || 0,
      totalSizeBytes,
      warningsCount: warnings.length,
    },
  };
}

/**
 * Разбирает готовый экспортный файл `theme-pack.json` (или голый ST `theme.json`) из буфера.
 */
export function parseThemePackBuffer(
  buffer,
  { limits = {}, submitterTelegram = null, extraAllowedStyles = null } = {},
) {
  const parsed = parseSafeJsonBuffer(buffer, {
    maxBytes: limits.maxPackBytes || 25 * 1024 * 1024,
    label: 'theme-pack.json',
  });
  if (!parsed.ok) {
    return { ok: false, isBareStTheme: false, errors: parsed.errors, warnings: [] };
  }

  const doc = parsed.data;

  // Случай 1: Готовый пакет из конструктора расширения (`st-theme-gallery-pack/v1`)
  if (doc.packFormat === 'st-theme-gallery-pack/v1' || (doc.stTheme && doc.meta)) {
    const preErrors = [];
    let previewDesktopBuf = null;
    let previewMobileBuf = null;
    let wallpaperDesktopBuf = null;
    let wallpaperMobileBuf = null;

    const rawDesktopPrev = doc.previews?.desktop || doc.previews?.desktopDataUrl;
    if (rawDesktopPrev) {
      const r = decodeSafeImageDataUrl(rawDesktopPrev, {
        maxBytes: limits.maxPreviewBytes,
        label: 'Превью ПК в theme-pack.json',
      });
      if (!r.ok) preErrors.push(r.error);
      else previewDesktopBuf = r.buffer;
    }

    const rawMobilePrev = doc.previews?.mobile || doc.previews?.mobileDataUrl;
    if (rawMobilePrev) {
      const r = decodeSafeImageDataUrl(rawMobilePrev, {
        maxBytes: limits.maxPreviewBytes,
        label: 'Превью телефона в theme-pack.json',
      });
      if (!r.ok) preErrors.push(r.error);
      else previewMobileBuf = r.buffer;
    }

    const rawDeskWp =
      typeof doc.wallpapers?.desktop === 'string'
        ? doc.wallpapers.desktop
        : doc.wallpapers?.desktop?.dataUrl;
    if (rawDeskWp) {
      const r = decodeSafeImageDataUrl(rawDeskWp, {
        maxBytes: limits.maxWallpaperBytes,
        label: 'Обои ПК в theme-pack.json',
      });
      if (!r.ok) preErrors.push(r.error);
      else wallpaperDesktopBuf = r.buffer;
    }

    const rawMobWp =
      typeof doc.wallpapers?.mobile === 'string'
        ? doc.wallpapers.mobile
        : doc.wallpapers?.mobile?.dataUrl;
    if (rawMobWp) {
      const r = decodeSafeImageDataUrl(rawMobWp, {
        maxBytes: limits.maxWallpaperBytes,
        label: 'Обои телефона в theme-pack.json',
      });
      if (!r.ok) preErrors.push(r.error);
      else wallpaperMobileBuf = r.buffer;
    }

    const norm = normalizeAndValidateSubmission(
      {
        meta: doc.meta || {},
        stTheme: doc.stTheme,
        previewDesktopBuf,
        previewMobileBuf,
        wallpaperDesktopBuf,
        wallpaperMobileBuf,
        submitterTelegram,
        extraAllowedStyles,
      },
      limits,
    );

    const allErrors = [...preErrors, ...norm.errors];
    return {
      ...norm,
      ok: allErrors.length === 0,
      isBareStTheme: false,
      errors: allErrors,
    };
  }

  // Случай 2: Креатор прислал обычный JSON темы SillyTavern (с полями name и custom_css)
  if (typeof doc.name === 'string' && ('custom_css' in doc || 'main_text_color' in doc)) {
    const audit = auditStThemeObject(doc);
    return {
      ok: audit.ok,
      isBareStTheme: true,
      stTheme: doc,
      errors: audit.errors,
      warnings: audit.warnings,
    };
  }

  return {
    ok: false,
    isBareStTheme: false,
    errors: [
      'Неизвестный формат JSON: отправьте либо `theme-pack.json` из вкладки «Предложить тему» расширения, либо стандартный JSON темы SillyTavern (с полем `name`)',
    ],
    warnings: [],
  };
}

/**
 * Разбирает `.zip` пакет темы (поддерживает внутри `theme-pack.json` ИЛИ `meta.json` + `theme.json` + картинки).
 */
export function parseThemeZipBuffer(
  zipBuffer,
  { limits = {}, submitterTelegram = null, extraAllowedStyles = null } = {},
) {
  const maxPackBytes = limits.maxPackBytes || 25 * 1024 * 1024;
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length > maxPackBytes) {
    return {
      ok: false,
      errors: [`Размер ZIP-архива превышает ${(maxPackBytes / 1024 / 1024).toFixed(1)} МБ`],
      warnings: [],
    };
  }

  let files;
  try {
    files = extractSafeZip(zipBuffer, {
      maxEntries: 20,
      maxTotalUncompressedBytes: maxPackBytes + 5 * 1024 * 1024,
      maxSingleFileBytes: limits.maxWallpaperBytes || 12 * 1024 * 1024,
    });
  } catch (err) {
    return { ok: false, errors: [err.message], warnings: [] };
  }

  // Приводим ключи к базовым именам (если файлы лежали в одной корневой папке внутри ZIP)
  const byBase = new Map();
  for (const [relPath, buf] of files.entries()) {
    byBase.set(path.posix.basename(relPath).toLowerCase(), { relPath, buf });
  }

  const findByPrefix = (prefixes) => {
    for (const [base, entry] of byBase.entries()) {
      if (prefixes.some((p) => base.startsWith(p))) return entry.buf;
    }
    return null;
  };

  let meta = {};
  let stTheme = null;
  let stThemeRawBytes = 0;

  let packAssets = null;
  const packEntry = byBase.get('theme-pack.json');
  if (packEntry) {
    const parsedPack = parseThemePackBuffer(packEntry.buf, {
      limits,
      submitterTelegram,
      extraAllowedStyles,
    });
    if (!parsedPack.ok && !parsedPack.catalogEntry) {
      return parsedPack;
    }
    meta = parsedPack.catalogEntry || {};
    packAssets = parsedPack.assets || null;
    const rawPackJson = parseSafeJsonBuffer(packEntry.buf, { maxBytes: maxPackBytes });
    if (rawPackJson.ok) {
      meta = rawPackJson.data.meta || meta;
      stTheme = rawPackJson.data.stTheme || null;
    }
  }

  if (!stTheme) {
    const themeEntry =
      byBase.get('theme.json') ||
      [...byBase.entries()].find(([k]) => k.endsWith('.json') && k !== 'meta.json' && k !== 'manifest.json')?.[1];
    if (!themeEntry) {
      return {
        ok: false,
        errors: ['Внутри ZIP-архива не найден `theme-pack.json` или `theme.json`'],
        warnings: [],
      };
    }
    const parsedTheme = parseSafeJsonBuffer(themeEntry.buf, {
      maxBytes: limits.maxThemeJsonBytes || 5 * 1024 * 1024,
      label: themeEntry.relPath,
    });
    if (!parsedTheme.ok) {
      return { ok: false, errors: parsedTheme.errors, warnings: [] };
    }
    stTheme = parsedTheme.data;
    stThemeRawBytes = themeEntry.buf.length;
  }

  const metaEntry = byBase.get('meta.json') || byBase.get('manifest.json');
  if (metaEntry && !packEntry) {
    const parsedMeta = parseSafeJsonBuffer(metaEntry.buf, {
      maxBytes: 256 * 1024,
      label: metaEntry.relPath,
    });
    if (!parsedMeta.ok) {
      return { ok: false, errors: parsedMeta.errors, warnings: [] };
    }
    meta = parsedMeta.data;
  }

  const previewDesktopBuf =
    findByPrefix(['preview-desktop.', 'preview_desktop.', 'desktop-preview.', 'preview.']) ||
    packAssets?.previewDesktop?.buffer ||
    null;
  const previewMobileBuf =
    findByPrefix(['preview-mobile.', 'preview_mobile.', 'mobile-preview.', 'phone.']) ||
    packAssets?.previewMobile?.buffer ||
    null;
  const wallpaperDesktopBuf =
    findByPrefix(['bg-desktop.', 'wallpaper-desktop.', 'bg.', 'wallpaper.']) ||
    packAssets?.wallpaperDesktop?.buffer ||
    null;
  const wallpaperMobileBuf =
    findByPrefix(['bg-mobile.', 'wallpaper-mobile.']) ||
    packAssets?.wallpaperMobile?.buffer ||
    null;

  return normalizeAndValidateSubmission(
    {
      meta,
      stTheme,
      stThemeRawBytes,
      previewDesktopBuf,
      previewMobileBuf,
      wallpaperDesktopBuf,
      wallpaperMobileBuf,
      submitterTelegram,
      extraAllowedStyles,
    },
    limits,
  );
}
