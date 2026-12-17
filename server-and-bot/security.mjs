/**
 * Многослойный модуль безопасности для приёма пользовательских тем SillyTavern:
 * - Проверка отсутствия UTF-8/UTF-16 BOM и нулевых байтов
 * - Защита от Prototype Pollution и невалидного JSON
 * - Декодирование CSS-комментариев и hex-эскейпов (\75\72\6c -> url) до сканирования
 * - Блокировка любых @import, внешних url(http/https///), javascript:/vbscript:/data:text/html,
 *   expression(), -moz-binding, behavior:, выхода из </style> и <script>
 * - Распаковка и проверка встроенных data:image/svg+xml на скрытые <script>, onload и внешние ссылки
 * - Изоляция селекторов самой витрины (.sttg-*) от перекрытия чужой темой
 * - Проверка магических байтов изображений (PNG / JPEG / WebP — запрет SVG/HTML под видом .jpg)
 * - Белый список декларативных модулей capabilities (0 пользовательского JS)
 */

export const DEFAULT_STYLE_CATEGORIES = [
  { id: 'minimalism', label: 'Минимализм' },
  { id: 'art', label: 'Арт / Иллюстративные' },
  { id: 'custom-layout', label: 'Кастом-лейаут' },
  { id: 'doomer', label: 'Думер / Пост-панк' },
  { id: 'fantasy', label: 'Фэнтези / Романтэнси' },
  { id: 'gothic', label: 'Готика / Дарк' },
  { id: 'scifi', label: 'Киберпанк / Sci-Fi' },
  { id: 'retro', label: 'Ретро / Винтаж / Y2K' },
  { id: 'cozy', label: 'Уютные / Пастель' },
  { id: 'anime', label: 'Аниме / Новелла' },
  { id: 'fandom', label: 'Игры / Фандомы' },
  { id: 'holiday', label: 'Праздничные' },
];

export const ALLOWED_STYLES = new Set(DEFAULT_STYLE_CATEGORIES.map((c) => c.id));

export const ALLOWED_COLORS = new Set([
  'red',
  'amber',
  'blue',
  'purple',
  'green',
  'dark',
  'light',
  'multicolor',
]);

export const ALLOWED_CAPABILITIES = new Set([
  'collapsibleTopBar',
  'loadingSplash',
  'customCssSpoiler',
  'editScrollLock',
  'pairedWallpapers',
]);

const CYRILLIC_MAP = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/**
 * Строгое экранирование всех 5 HTML-символов (& < > " ') по чеклисту st-security-review.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Генерирует безопасный slug темы с транслитерацией кириллицы.
 */
export function slugify(input, fallback = 'theme') {
  const lower = String(input ?? '').trim().toLowerCase();
  let transliterated = '';
  for (const ch of lower) {
    transliterated += Object.hasOwn(CYRILLIC_MAP, ch) ? CYRILLIC_MAP[ch] : ch;
  }
  const cleaned = transliterated
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60)
    .replace(/-+$/g, '');

  if (!cleaned) return fallback;
  return /^[a-z0-9]/.test(cleaned) ? cleaned : `t-${cleaned}`.slice(0, 60);
}

export function isValidSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9][a-z0-9-_]{1,62}$/.test(slug);
}

export function isValidCategorySlug(id) {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-_]{1,39}$/.test(id);
}

export function sanitizeSuggestedCategory(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function slugifyCategoryId(label, fallback = 'custom-style') {
  const base = slugify(label, fallback)
    .slice(0, 39)
    .replace(/[-_]+$/g, '');
  if (!base) return fallback;
  if (base.length < 2) return `cat-${base}`;
  return isValidCategorySlug(base) ? base : fallback;
}

export function isValidHexColor(color) {
  return typeof color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color.trim());
}

/**
 * Проверяет буфер на наличие UTF-8 / UTF-16 / UTF-32 BOM.
 */
export function detectBom(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 2) return null;
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'UTF-8 BOM (EF BB BF)';
  }
  if (buffer.length >= 4 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0xfe && buffer[3] === 0xff) {
    return 'UTF-32 BE BOM';
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xfe && buffer[2] === 0x00 && buffer[3] === 0x00) {
    return 'UTF-32 LE BOM';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return 'UTF-16 LE BOM';
  }
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    return 'UTF-16 BE BOM';
  }
  return null;
}

/**
 * Безопасный парсинг JSON-буфера с проверкой BOM, размера и Prototype Pollution.
 */
export function parseSafeJsonBuffer(buffer, { maxBytes = 5 * 1024 * 1024, label = 'JSON' } = {}) {
  const errors = [];
  if (!Buffer.isBuffer(buffer)) {
    return { ok: false, data: null, errors: [`${label}: ожидался бинарный буфер`] };
  }
  if (buffer.length === 0) {
    return { ok: false, data: null, errors: [`${label}: файл пуст`] };
  }
  if (buffer.length > maxBytes) {
    return {
      ok: false,
      data: null,
      errors: [
        `${label}: превышен максимальный размер (${(buffer.length / 1024 / 1024).toFixed(2)} МБ > ${(maxBytes / 1024 / 1024).toFixed(2)} МБ)`,
      ],
    };
  }

  const bom = detectBom(buffer);
  if (bom) {
    errors.push(`${label}: обнаружен ${bom}. Сохраните файл в чистом UTF-8 без BOM`);
    return { ok: false, data: null, errors };
  }

  if (buffer.includes(0x00)) {
    return { ok: false, data: null, errors: [`${label}: обнаружены бинарные нулевые байты`] };
  }

  const text = buffer.toString('utf8');
  let poisonedKey = null;
  let parsed;
  try {
    parsed = JSON.parse(text, function reviver(key, value) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        poisonedKey = key;
      }
      return value;
    });
  } catch (err) {
    return {
      ok: false,
      data: null,
      errors: [`${label}: синтаксическая ошибка JSON (${err.message})`],
    };
  }

  if (poisonedKey) {
    return {
      ok: false,
      data: null,
      errors: [`${label}: запрещённый ключ "${poisonedKey}" (защита от Prototype Pollution)`],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      data: null,
      errors: [`${label}: корневой элемент должен быть JSON-объектом {...}`],
    };
  }

  return { ok: true, data: parsed, errors: [] };
}

/**
 * Снимает CSS-комментарии и раскрывает CSS hex-эскейпы (\75\72\6c -> url),
 * чтобы злоумышленник не мог обойти проверку через разбивку комментариями или \40import.
 */
export function decodeCssObfuscation(css) {
  const withoutComments = String(css ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\\r?\n/g, '');

  return withoutComments
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        return ' ';
      }
      return String.fromCodePoint(cp);
    })
    .replace(/\\([^\r\n0-9a-fA-F])/g, '$1');
}

/**
 * Проверяет баланс фигурных скобок {} в CSS с учётом строковых литералов и комментариев.
 */
export function checkBalancedCssBraces(css) {
  const s = String(css ?? '');
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inComment = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
      }
      continue;
    }

    if (inSingle) {
      if (ch === '\\') {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      inComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth < 0) {
        return { ok: false, reason: 'Лишняя закрывающая скобка `}` в custom_css' };
      }
    }
  }

  if (inComment) {
    return { ok: false, reason: 'Незакрытый комментарий `/* ...` в custom_css' };
  }
  if (inSingle || inDouble) {
    return { ok: false, reason: 'Незакрытая кавычка строкового литерала в custom_css' };
  }
  if (depth !== 0) {
    return { ok: false, reason: `Несбалансированные фигурные скобки \`{}\` в custom_css (остаток: ${depth})` };
  }

  return { ok: true };
}

/**
 * Извлекает все аргументы url(...) из CSS с поддержкой кавычек и вложенных скобок в data-URI.
 */
export function extractCssUrls(cssText) {
  const urls = [];
  const lower = cssText.toLowerCase();
  let idx = 0;

  while (idx < cssText.length) {
    const found = lower.indexOf('url(', idx);
    if (found === -1) break;

    // Убедимся, что перед url( нет буквы/цифры идентификатора (например my_url())
    if (found > 0 && /[a-z0-9_-]/i.test(cssText[found - 1])) {
      idx = found + 4;
      continue;
    }

    let p = found + 4;
    while (p < cssText.length && /\s/.test(cssText[p])) p++;

    const quote = cssText[p] === '"' || cssText[p] === "'" ? cssText[p] : null;
    if (quote) p++;

    let value = '';
    let closed = false;

    if (quote) {
      while (p < cssText.length) {
        const ch = cssText[p];
        if (ch === '\\' && p + 1 < cssText.length) {
          value += cssText[p + 1];
          p += 2;
          continue;
        }
        if (ch === quote) {
          p++;
          while (p < cssText.length && /\s/.test(cssText[p])) p++;
          if (cssText[p] === ')') {
            closed = true;
            p++;
          }
          break;
        }
        value += ch;
        p++;
      }
    } else {
      let parenDepth = 1;
      while (p < cssText.length) {
        const ch = cssText[p];
        if (ch === '\\' && p + 1 < cssText.length) {
          value += cssText[p + 1];
          p += 2;
          continue;
        }
        if (ch === '(') {
          parenDepth++;
        } else if (ch === ')') {
          parenDepth--;
          if (parenDepth === 0) {
            closed = true;
            p++;
            break;
          }
        }
        value += ch;
        p++;
      }
    }

    urls.push({ raw: value.trim(), unclosed: !closed });
    idx = p;
  }

  return urls;
}

/**
 * Проверяет встроенный data:image/svg+xml на отсутствие <script>, on* обработчиков и внешних запросов.
 */
function inspectDataSvgUrl(dataUrl) {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return 'Некорректный формат data:image/svg+xml';

  const header = dataUrl.slice(0, commaIdx).toLowerCase();
  const payload = dataUrl.slice(commaIdx + 1);

  let decodedSvg = '';
  try {
    if (header.includes(';base64')) {
      decodedSvg = Buffer.from(payload.replace(/\s+/g, ''), 'base64').toString('utf8');
    } else {
      decodedSvg = decodeURIComponent(payload);
    }
  } catch {
    return 'Не удалось декодировать встроенный data:image/svg+xml';
  }

  const compact = decodedSvg.replace(/\0/g, '');
  if (/<\s*script\b/i.test(compact)) {
    return 'Встроенный SVG внутри url(...) содержит запрещённый тег <script>';
  }
  if (/<\s*foreignobject\b/i.test(compact)) {
    return 'Встроенный SVG внутри url(...) содержит запрещённый <foreignObject>';
  }
  if (/\bon[a-z]+\s*=/i.test(compact)) {
    return 'Встроенный SVG внутри url(...) содержит JS-обработчик событий (onload/onerror/...)';
  }
  if (/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i.test(compact)) {
    return 'Встроенный SVG внутри url(...) содержит опасную схему javascript:/data:text/html';
  }
  if (/(?:href|src)\s*=\s*["']?\s*(?:https?:|\/\/)/i.test(compact) || /@import\b/i.test(compact)) {
    return 'Встроенный SVG внутри url(...) обращается к внешнему серверу (утечка IP)';
  }
  if (/url\s*\(\s*["']?\s*(?:https?:|\/\/)/i.test(compact)) {
    return 'Встроенный SVG внутри url(...) подгружает внешний ресурс по HTTP(S)';
  }

  return null;
}

/**
 * Проверяет один URL из CSS url(...). Возвращает текст ошибки или null, если URL безопасен.
 */
export function validateCssUrlTarget(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim().replace(/[\u0000-\u001f\u007f]/g, '');
  if (!trimmed) return null;

  // Разрешаем локальные SVG-фильтры (#rough-blue, %23r и т.д.)
  if (trimmed.startsWith('#') || /^%23[a-z0-9_-]+$/i.test(trimmed)) {
    return null;
  }

  const lower = trimmed.toLowerCase();

  // Блокируем любые активные/исполняемые схемы
  if (/^(?:javascript|vbscript|livescript|mocha)\s*:/i.test(lower)) {
    return `Запрещённая JS-схема в url(${trimmed.slice(0, 60)})`;
  }

  // Блокируем внешние сетевые запросы (защита приватности и IP пользователей Таверны)
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('//') ||
    lower.startsWith('ws://') ||
    lower.startsWith('wss://') ||
    lower.startsWith('ftp://') ||
    lower.startsWith('file:')
  ) {
    return `Внешний сетевой ресурс запрещён в url(${trimmed.slice(0, 80)}) — используйте локальные файлы пакета или безопасный data:image/*`;
  }

  // Разбираем data: URI по строгому белому списку
  if (lower.startsWith('data:')) {
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
      return null;
    }
    if (
      /^data:(?:font\/(?:woff2?|ttf|otf)|application\/(?:font-woff2?|x-font-woff|x-font-ttf|vnd\.ms-fontobject));base64,[a-z0-9+/=\s]+$/i.test(
        trimmed,
      )
    ) {
      return null;
    }
    if (lower.startsWith('data:image/svg+xml')) {
      return inspectDataSvgUrl(trimmed);
    }
    return `Неразрешённый тип data-URI в custom_css: ${trimmed.slice(0, 64)}...`;
  }

  // Любая другая неизвестная схема с двоеточием запрещена
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return `Неизвестная URI-схема в url(${trimmed.slice(0, 60)})`;
  }

  // Относительные локальные пути Таверны (/backgrounds/..., /img/..., themes/...)
  if (trimmed.includes('..') || trimmed.includes('\\')) {
    return `Обход директорий (..) или обратный слэш запрещён в url(${trimmed.slice(0, 60)})`;
  }

  if (!/^[a-zA-Z0-9/_.\-% ~()\u0400-\u04FF]+$/.test(trimmed)) {
    return `Подозрительные символы в относительном пути url(${trimmed.slice(0, 60)})`;
  }

  return null;
}

/**
 * Полный аудит custom_css темы SillyTavern.
 */
export function auditCustomCss(customCss) {
  const errors = [];
  const warnings = [];
  const css = String(customCss ?? '');

  if (!css.trim()) {
    return { ok: true, errors, warnings, stats: { length: 0, urlCount: 0 } };
  }

  const braceCheck = checkBalancedCssBraces(css);
  if (!braceCheck.ok) {
    errors.push(braceCheck.reason);
  }

  const decoded = decodeCssObfuscation(css);

  for (const variant of [css, decoded]) {
    // Стираем строковые литералы перед проверкой @import, чтобы слово "@import" в content: "..." не давало ложных срабатываний
    const withoutStrings = variant.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');

    if (/@import\b/i.test(withoutStrings)) {
      errors.push(
        'Запрещена директива `@import` в custom_css (подгрузка внешних стилей и шрифтов с CDN раскрывает IP пользователя). Встройте шрифт локально в data:font/woff2 или используйте системный стек',
      );
      break;
    }

    if (/(?:^|[^a-z0-9_-])expression\s*\(/i.test(withoutStrings)) {
      errors.push('Запрещена конструкция `expression(...)` в custom_css');
      break;
    }

    if (/-moz-binding\s*:/i.test(withoutStrings) || /(?:^|[;{\s])behavior\s*:/i.test(withoutStrings)) {
      errors.push('Запрещены устаревшие исполняемые CSS-свойства (`-moz-binding` / `behavior`)');
      break;
    }

    if (/<\s*\/?\s*(?:style|script|iframe|object|embed|svg|link|meta)\b/i.test(variant)) {
      errors.push('Обнаружена попытка HTML/XSS-выхода из CSS (`</style>`, `<script>` и т.п.)');
      break;
    }

    if (/(?:javascript|vbscript)\s*:/i.test(variant) || /data\s*:\s*text\/(?:html|javascript)/i.test(variant)) {
      errors.push('Обнаружена опасная схема `javascript:` / `vbscript:` / `data:text/html` в custom_css');
      break;
    }

    if (/\.sttg-[a-z0-9_-]*/i.test(withoutStrings)) {
      errors.push(
        'Тема не должна переопределять изолированные классы самой витрины `.sttg-*` (защита интерфейса галереи от перекрытия)',
      );
      break;
    }
  }

  const rawUrls = extractCssUrls(css);
  const decodedUrls = extractCssUrls(decoded);
  const allUrls = [...rawUrls, ...decodedUrls];

  for (const item of allUrls) {
    if (item.unclosed) {
      errors.push('Незакрытая конструкция `url(...` в custom_css');
      break;
    }
    const urlErr = validateCssUrlTarget(item.raw);
    if (urlErr && !errors.includes(urlErr)) {
      errors.push(urlErr);
    }
  }

  if (css.length > 450 * 1024) {
    warnings.push(
      `Большой размер custom_css (${Math.round(css.length / 1024)} КБ) — рекомендуется включить модуль customCssSpoiler для оптимизации рендера`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      length: Buffer.byteLength(css, 'utf8'),
      urlCount: rawUrls.length,
    },
  };
}

const COLOR_FIELD_PATTERN =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\([^;{}<>()]{1,50}\)|transparent|inherit|currentColor)$/i;

/**
 * Проверяет JSON-объект самой темы SillyTavern (stTheme), включая защиту скалярных полей цвета от CSS/HTML-инъекций.
 */
export function auditStThemeObject(stTheme) {
  const errors = [];
  const warnings = [];

  if (!stTheme || typeof stTheme !== 'object' || Array.isArray(stTheme)) {
    return { ok: false, errors: ['Объект темы SillyTavern (stTheme) отсутствует или некорректен'], warnings };
  }

  if (typeof stTheme.name !== 'string' || !stTheme.name.trim()) {
    errors.push('В JSON темы SillyTavern отсутствует обязательное строковое поле `name`');
  } else if (stTheme.name.length > 120) {
    errors.push('Поле `name` в теме SillyTavern длиннее 120 символов');
  }

  if (stTheme.custom_css !== undefined && typeof stTheme.custom_css !== 'string') {
    errors.push('Поле `custom_css` должно быть строкой');
  }

  // Блокируем скрытые исполняемые поля, если кто-то попытался протащить скрипт в JSON темы
  for (const forbiddenKey of ['js', 'script', 'scripts', 'custom_js', 'eval', 'onload', 'html']) {
    if (Object.hasOwn(stTheme, forbiddenKey)) {
      errors.push(`Запрещённое поле \`${forbiddenKey}\` внутри JSON темы SillyTavern (разрешены только стили и цвета)`);
    }
  }

  // Проверяем все цветовые поля темы, чтобы в main_text_color не подложили "red; background:url(https://...)"
  for (const [key, val] of Object.entries(stTheme)) {
    if (key === 'name' || key === 'custom_css') continue;
    if (key.endsWith('_color') && typeof val === 'string' && val.trim() !== '') {
      if (!COLOR_FIELD_PATTERN.test(val.trim())) {
        errors.push(`Подозрительное значение цветового поля \`${key}\`: "${val.slice(0, 40)}"`);
      }
    } else if (typeof val === 'string' && val.length > 500) {
      errors.push(`Неожиданно длинное строковое поле \`${key}\` (${val.length} симв.) в JSON темы`);
    }
  }

  const cssAudit = auditCustomCss(stTheme.custom_css || '');
  errors.push(...cssAudit.errors);
  warnings.push(...cssAudit.warnings);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    cssStats: cssAudit.stats,
  };
}

/**
 * Валидирует и очищает декларативные модули capabilities (строго без JS).
 */
export function sanitizeCapabilities(rawCaps = {}) {
  const errors = [];
  if (rawCaps === null || rawCaps === undefined) {
    return {
      ok: true,
      errors,
      capabilities: {
        collapsibleTopBar: false,
        loadingSplash: false,
        customCssSpoiler: false,
        editScrollLock: false,
        pairedWallpapers: false,
      },
    };
  }

  if (typeof rawCaps !== 'object' || Array.isArray(rawCaps)) {
    return { ok: false, errors: ['Поле `capabilities` должно быть объектом'], capabilities: null };
  }

  for (const key of Object.keys(rawCaps)) {
    if (!ALLOWED_CAPABILITIES.has(key)) {
      errors.push(
        `Неизвестный или запрещённый модуль \`capabilities.${key}\`. Допустимы только декларативные модули: ${[...ALLOWED_CAPABILITIES].join(', ')}`,
      );
    }
  }

  let collapsibleTopBar = false;
  if (rawCaps.collapsibleTopBar) {
    if (rawCaps.collapsibleTopBar === true) {
      collapsibleTopBar = { enabled: true, label: '[· v ·]' };
    } else if (typeof rawCaps.collapsibleTopBar === 'object') {
      const label = String(rawCaps.collapsibleTopBar.label || '[· v ·]').slice(0, 24);
      collapsibleTopBar = rawCaps.collapsibleTopBar.enabled === false ? false : { enabled: true, label };
    }
  }

  let loadingSplash = false;
  if (rawCaps.loadingSplash) {
    if (rawCaps.loadingSplash === true) {
      loadingSplash = { enabled: true, title: '', subtitle: '', accentColor: '#c84b4b' };
    } else if (typeof rawCaps.loadingSplash === 'object') {
      const accent = isValidHexColor(rawCaps.loadingSplash.accentColor)
        ? rawCaps.loadingSplash.accentColor.trim()
        : '#c84b4b';
      loadingSplash =
        rawCaps.loadingSplash.enabled === false
          ? false
          : {
              enabled: true,
              title: String(rawCaps.loadingSplash.title || '').slice(0, 80),
              subtitle: String(rawCaps.loadingSplash.subtitle || '').slice(0, 140),
              accentColor: accent,
              style: String(rawCaps.loadingSplash.style || 'default')
                .replace(/[^a-z0-9-_]/gi, '')
                .slice(0, 32),
            };
    }
  }

  let pairedWallpapers = false;
  if (rawCaps.pairedWallpapers) {
    if (rawCaps.pairedWallpapers === true) {
      pairedWallpapers = { enabled: true };
    } else if (typeof rawCaps.pairedWallpapers === 'object' && rawCaps.pairedWallpapers.enabled !== false) {
      pairedWallpapers = {
        enabled: true,
        desktopName: String(rawCaps.pairedWallpapers.desktopName || '').slice(0, 100),
        mobileName: String(rawCaps.pairedWallpapers.mobileName || '').slice(0, 100),
      };
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    capabilities: {
      collapsibleTopBar,
      loadingSplash,
      customCssSpoiler: Boolean(rawCaps.customCssSpoiler),
      editScrollLock: Boolean(rawCaps.editScrollLock),
      pairedWallpapers,
    },
  };
}

/**
 * Проверяет бинарный буфер изображения по магическим байтам (PNG, JPEG, WebP).
 * Категорически отклоняет SVG/HTML/скрипты под видом картинок (защита от Stored XSS на статике VPS).
 */
export function validateImageBuffer(buffer, { maxBytes = 5 * 1024 * 1024, label = 'Изображение' } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    return { ok: false, error: `${label}: файл слишком мал или повреждён` };
  }
  if (buffer.length > maxBytes) {
    return {
      ok: false,
      error: `${label}: превышен лимит размера (${(buffer.length / 1024 / 1024).toFixed(2)} МБ > ${(maxBytes / 1024 / 1024).toFixed(2)} МБ)`,
    };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ok: true, ext: 'png', mime: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ok: true, ext: 'jpg', mime: 'image/jpeg' };
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ok: true, ext: 'webp', mime: 'image/webp' };
  }

  return {
    ok: false,
    error: `${label}: разрешены только настоящие растровые изображения PNG, JPEG или WebP (SVG/HTML запрещены для защиты от XSS)`,
  };
}

/**
 * Декодирует data:image/(png|jpeg|webp);base64,... в проверенный бинарный буфер.
 */
export function decodeSafeImageDataUrl(dataUrl, { maxBytes = 5 * 1024 * 1024, label = 'Изображение' } = {}) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return { ok: false, error: `${label}: ожидался data:image/(png|jpeg|webp);base64,...` };
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return {
      ok: false,
      error: `${label}: поддерживаются только base64 data-URL форматов PNG, JPEG или WebP`,
    };
  }
  const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  const check = validateImageBuffer(buf, { maxBytes, label });
  if (!check.ok) return check;
  return { ok: true, buffer: buf, ext: check.ext, mime: check.mime };
}

function sanitizeChannelTitle(rawTitle) {
  if (typeof rawTitle !== 'string') return '';
  return rawTitle
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/**
 * Нормализует и проверяет ссылку на Telegram-канал / группу креатора (или внешний https:// ресурс).
 * Превращает `@my_channel` и `t.me/my_channel` в `https://t.me/my_channel`, блокируя `javascript:` и битые URL.
 */
export function normalizeAuthorChannel(rawUrl, rawChannelTitle = '') {
  const explicitTitle = sanitizeChannelTitle(rawChannelTitle);
  if (rawUrl === undefined || rawUrl === null) {
    return { ok: true, url: '', channelTitle: '' };
  }
  if (typeof rawUrl !== 'string') {
    return { ok: false, url: '', channelTitle: '', error: 'Ссылка на канал должна быть строкой' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: true, url: '', channelTitle: '' };
  }

  if (/[\u0000-\u001f\u007f\s<>"'`]/.test(trimmed)) {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Ссылка содержит недопустимые символы или пробелы. Укажи @канал или https://t.me/канал',
    };
  }

  if (/^(?:javascript|vbscript|data|file|about|blob|mailto|tel):/i.test(trimmed)) {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Разрешены только безопасные https:// ссылки или @ник Telegram-канала',
    };
  }

  if (trimmed.startsWith('@')) {
    const handle = trimmed.slice(1);
    if (!/^[a-zA-Z][a-zA-Z0-9_]{2,63}$/.test(handle)) {
      return {
        ok: false,
        url: '',
        channelTitle: '',
        error: 'Ник Telegram-канала должен начинаться с буквы и содержать латиницу, цифры или _ (например @my_channel)',
      };
    }
    return {
      ok: true,
      url: `https://t.me/${handle}`,
      channelTitle: explicitTitle || handle,
    };
  }

  let candidate = trimmed;
  if (/^(?:www\.)?(?:t\.me|telegram\.me)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (/^http:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i.test(candidate)) {
    candidate = candidate.replace(/^http:\/\//i, 'https://');
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Некорректный формат ссылки. Отправь @канал или ссылку вида https://t.me/канал',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Разрешены только защищённые ссылки со схемой https:// (или @канал)',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Ссылка не должна содержать логин или пароль в адресе',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(host)) {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Указан некорректный домен в ссылке',
    };
  }

  if (['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me'].includes(host)) {
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
    if (!cleanPath) {
      return {
        ok: false,
        url: '',
        channelTitle: '',
        error: 'Укажи имя канала после https://t.me/ (например https://t.me/my_channel)',
      };
    }

    const previewMatch = cleanPath.match(/^s\/([a-zA-Z][a-zA-Z0-9_]{2,63})(?:\/\d+)?$/);
    if (previewMatch) {
      const handle = previewMatch[1];
      return {
        ok: true,
        url: `https://t.me/${handle}`,
        channelTitle: explicitTitle || handle,
      };
    }

    const publicMatch = cleanPath.match(/^([a-zA-Z][a-zA-Z0-9_]{2,63})(?:\/(\d+))?$/);
    if (publicMatch) {
      const handle = publicMatch[1];
      const msgPart = publicMatch[2] ? `/${publicMatch[2]}` : '';
      return {
        ok: true,
        url: `https://t.me/${handle}${msgPart}`,
        channelTitle: explicitTitle || handle,
      };
    }

    const inviteMatch = cleanPath.match(/^(?:\+([A-Za-z0-9_-]{4,64})|joinchat\/([A-Za-z0-9_-]{4,64}))$/);
    if (inviteMatch) {
      return {
        ok: true,
        url: `https://t.me/${cleanPath}`,
        channelTitle: explicitTitle || 'Telegram',
      };
    }

    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Некорректная ссылка на Telegram-канал (пример: https://t.me/my_channel или @my_channel)',
    };
  }

  const finalUrl = parsed.toString();
  if (finalUrl.length > 200) {
    return {
      ok: false,
      url: '',
      channelTitle: '',
      error: 'Ссылка слишком длинная (максимум 200 символов)',
    };
  }

  return {
    ok: true,
    url: finalUrl,
    channelTitle: explicitTitle || host.replace(/^www\./i, ''),
  };
}

/**
 * Валидирует публичную ссылку автора (поддерживает @канал, t.me/канал и https:// ссылки, режет javascript:).
 */
export function sanitizeHttpsUrl(rawUrl) {
  const norm = normalizeAuthorChannel(rawUrl);
  return norm.ok ? norm.url : '';
}
