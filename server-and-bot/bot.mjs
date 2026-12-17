import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import {
  normalizeAndValidateSubmission,
  parseThemePackBuffer,
  parseThemeZipBuffer,
} from './pack-normalizer.mjs';
import {
  createPublisher,
  mergeKnownCategories,
  writeFileAtomic,
} from './publisher.mjs';
import {
  DEFAULT_STYLE_CATEGORIES,
  auditStThemeObject,
  escapeHtml,
  normalizeAuthorChannel,
  parseSafeJsonBuffer,
  sanitizeSuggestedCategory,
  slugify,
  validateImageBuffer,
} from './security.mjs';
import { TelegramApiClient } from './telegram-api.mjs';

const STYLE_ICONS = {
  minimalism: '🪶',
  art: '🎨',
  'custom-layout': '📐',
  doomer: '🏙',
  fantasy: '🐉',
  gothic: '🕯',
  scifi: '🚀',
  retro: '📼',
  cozy: '☕',
  anime: '🌸',
  fandom: '🎮',
  holiday: '✨',
};

function formatStyleLabel(cat) {
  const icon = STYLE_ICONS[cat.id];
  return icon ? `${icon} ${cat.label}` : `🏷 ${cat.label}`;
}

const COLOR_LABELS = [
  ['red', '🔴 Красный'],
  ['amber', '🟠 Янтарный'],
  ['blue', '🔵 Голубой'],
  ['purple', '🟣 Фиолетовый'],
  ['green', '🟢 Зелёный'],
  ['dark', '⚫ Тёмный'],
  ['light', '⚪ Светлый'],
  ['multicolor', '🌈 Разноцветный'],
];

const BUG_PROJECTS = [
  ['inner-world', '🧠 Внутренний мир (InnerWorld)'],
  ['themateka', '🎨 Тематека (Themateka)'],
  ['sloppy-themes', '🖼 Темы Sloppy для ST'],
  ['other', '🧩 Другое расширение'],
];

const ALLOWED_BUG_DOC_EXTS = new Set(['.txt', '.json', '.log', '.png', '.jpg', '.jpeg', '.webp']);

function getPublicShowcaseUrl(config) {
  const base = String(config?.publicBaseUrl || '').trim();
  if (/^https:\/\//i.test(base)) {
    return base;
  }
  const owner = config?.github?.owner || 'sloppyvrush';
  const repo = config?.github?.repo || 'SillyTavern-Themateka';
  return `https://github.com/${owner}/${repo}`;
}

function buildMainMenuKeyboard(config) {
  return {
    inline_keyboard: [
      [{ text: '🎨 Предложить тему в Тематеку', callback_data: 'menu:submit' }],
      [{ text: '🐞 Баг-репорт / проблема с расширением', callback_data: 'menu:bug' }],
      [{ text: '📂 Открыть витрину Themateka', url: getPublicShowcaseUrl(config) }],
    ],
  };
}

function buildBugProjectKeyboard(bugDraft = null) {
  const rows = BUG_PROJECTS.map(([key, label]) => [
    {
      text: bugDraft?.projectKey === key ? `✅ ${label}` : label,
      callback_data: `bug:proj:${key}`,
    },
  ]);
  if (bugDraft?.projectKey) {
    rows.push([{ text: 'Далее ➡️', callback_data: 'bug:next_collect' }]);
  }
  rows.push([
    { text: '⬅ Назад', callback_data: 'bug:back' },
    { text: '✖️ Отмена', callback_data: 'bug:cancel' },
  ]);
  return { inline_keyboard: rows };
}

function buildBugCollectKeyboard(hasContent = false) {
  const rows = [];
  if (hasContent) {
    rows.push([{ text: '📨 Отправить отчёт', callback_data: 'bug:send' }]);
    rows.push([{ text: '🧹 Очистить черновик описания', callback_data: 'bug:clear_content' }]);
  }
  rows.push([
    { text: '⬅ Назад', callback_data: 'bug:back' },
    { text: '✖️ Отмена', callback_data: 'bug:cancel' },
  ]);
  return { inline_keyboard: rows };
}

function buildBugAdminKeyboard(bugId, status = 'open') {
  if (status === 'closed') {
    return { inline_keyboard: [] };
  }
  const rows = [];
  if (status !== 'in_progress') {
    rows.push([
      {
        text: '✅ Взяла в работу (уведомить автора)',
        callback_data: `bugmod:take:${bugId}`,
      },
    ]);
  }
  rows.push([
    {
      text: '💬 Ответить автору через бота',
      callback_data: `bugmod:reply:${bugId}`,
    },
  ]);
  rows.push([
    {
      text: '🗑 Закрыть тикет',
      callback_data: `bugmod:close:${bugId}`,
    },
  ]);
  return { inline_keyboard: rows };
}

function sanitizeAttachmentName(rawName, fallback = 'attachment.txt') {
  const base = path.posix
    .basename(String(rawName || '').replace(/\\/g, '/'))
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return base || fallback;
}

function formatBugReportCardHtml(ticket) {
  const { bugId, projectLabel, reporter, description, attachmentRefs = [] } = ticket;
  const handlePart = reporter.username
    ? `@${escapeHtml(reporter.username)}`
    : '<i>без @ника</i>';
  const namePart = reporter.firstName ? `${escapeHtml(reporter.firstName)} (${handlePart})` : handlePart;
  const attSummary =
    attachmentRefs.length === 0
      ? 'нет'
      : `${attachmentRefs.length} (${attachmentRefs.map((a) => escapeHtml(a.filename)).join(', ')})`;

  return [
    `🐞 <b>#БАГ_РЕПОРТ</b> <code>#${escapeHtml(bugId)}</code>`,
    '',
    `🧩 <b>Проект:</b> ${escapeHtml(projectLabel)}`,
    `👤 <b>Отправитель:</b> ${namePart} [TG ID: <code>${escapeHtml(reporter.id)}</code>]`,
    `📎 <b>Вложения:</b> ${attSummary}`,
    '',
    `📝 <b>Описание:</b>`,
    escapeHtml(description),
  ].join('\n');
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(2)} МБ`;
}

function buildStyleKeyboard(
  selectedStyles = [],
  availableCategories = DEFAULT_STYLE_CATEGORIES,
  suggestedCategory = '',
) {
  const set = new Set(selectedStyles);
  const categories = mergeKnownCategories(availableCategories);
  const rows = [];
  for (let i = 0; i < categories.length; i += 2) {
    const pair = categories.slice(i, i + 2).map((cat) => ({
      text: `${set.has(cat.id) ? '✅' : '⬜'} ${formatStyleLabel(cat)}`,
      callback_data: `wiz:style:${cat.id}`,
    }));
    rows.push(pair);
  }
  rows.push([
    {
      text: suggestedCategory
        ? `➕ Предложить свою категорию («${suggestedCategory.slice(0, 18)}»)`
        : '➕ Предложить свою категорию',
      callback_data: 'wiz:suggest_cat',
    },
  ]);
  if (suggestedCategory) {
    rows.push([
      {
        text: '🗑 Убрать предложенную категорию',
        callback_data: 'wiz:clear_suggest_cat',
      },
    ]);
  }
  rows.push([{ text: 'Далее: выбрать цвета ➡️', callback_data: 'wiz:styles_done' }]);
  rows.push([
    { text: '⬅ Назад', callback_data: 'wiz:back' },
    { text: '✖️ Отмена', callback_data: 'wiz:cancel' },
  ]);
  return { inline_keyboard: rows };
}

function buildColorKeyboard(selectedColors = []) {
  const set = new Set(selectedColors);
  const rows = [];
  for (let i = 0; i < COLOR_LABELS.length; i += 2) {
    const pair = COLOR_LABELS.slice(i, i + 2).map(([key, label]) => ({
      text: `${set.has(key) ? '✅' : '⬜'} ${label}`,
      callback_data: `wiz:color:${key}`,
    }));
    rows.push(pair);
  }
  rows.push([{ text: 'Далее: теги витрины ➡️', callback_data: 'wiz:colors_done' }]);
  rows.push([
    { text: '⬅ Назад', callback_data: 'wiz:back' },
    { text: '✖️ Отмена', callback_data: 'wiz:cancel' },
  ]);
  return { inline_keyboard: rows };
}

function buildFeatureFlagsKeyboard(draft) {
  const animated = Boolean(draft.animated);
  const minimalism = Boolean(draft.styles?.includes('minimalism'));
  return {
    inline_keyboard: [
      [
        {
          text: animated ? '⚡ С CSS-анимациями (вкл)' : '🧘 Без анимаций / Static (вкл)',
          callback_data: 'wiz:toggle_anim',
        },
      ],
      [
        {
          text: minimalism ? '✅ 🪶 Минимализм: Да' : '⬜ 🪶 Минимализм: Нет',
          callback_data: 'wiz:toggle_min',
        },
      ],
      [{ text: 'Далее: загрузить превью ➡️', callback_data: 'wiz:flags_done' }],
      [
        { text: '⬅ Назад', callback_data: 'wiz:back' },
        { text: '✖️ Отмена', callback_data: 'wiz:cancel' },
      ],
    ],
  };
}

function buildModerationKeyboard(subId, suggestedCategory = '') {
  const cleanSuggested = sanitizeSuggestedCategory(suggestedCategory);
  if (cleanSuggested) {
    return {
      inline_keyboard: [
        [{ text: '✅ Одобрить + добавить категорию', callback_data: `mod:approve_cat:${subId}` }],
        [{ text: '✅ Одобрить (без новой категории)', callback_data: `mod:approve_nocat:${subId}` }],
        [{ text: '💬 На доработку (написать комментарий)', callback_data: `mod:revise:${subId}` }],
        [{ text: '❌ Отклонить', callback_data: `mod:reject:${subId}` }],
      ],
    };
  }
  return {
    inline_keyboard: [
      [{ text: '✅ Одобрить и опубликовать', callback_data: `mod:approve:${subId}` }],
      [{ text: '💬 На доработку (написать комментарий)', callback_data: `mod:revise:${subId}` }],
      [{ text: '❌ Отклонить', callback_data: `mod:reject:${subId}` }],
    ],
  };
}

function formatModerationCardHtml(record, availableCategories = DEFAULT_STYLE_CATEGORIES) {
  const { subId, catalogEntry, securitySummary, warnings = [], submitter, suggestedCategory = '' } = record;
  const knownCats = mergeKnownCategories(availableCategories);
  const styleNames = (catalogEntry.styles || [])
    .map((k) => {
      const found = knownCats.find((c) => c.id === k);
      return found ? formatStyleLabel(found) : k;
    })
    .join(', ');
  const colorNames = (catalogEntry.colors || [])
    .map((k) => COLOR_LABELS.find(([id]) => id === k)?.[1] || k)
    .join(', ');

  const featureTags = [
    catalogEntry.features.animated ? '⚡ С CSS-анимациями' : '🧘 Без анимаций',
    ...(catalogEntry.features.minimalism ? ['🪶 Минимализм'] : []),
    catalogEntry.features.hasMobile ? '📱 ПК + Телефон' : '🖥 Только ПК',
    ...(catalogEntry.files.wallpaperDesktop || catalogEntry.files.wallpaperMobile ? ['🖼 С обоями'] : []),
  ].join(' · ');

  const secBadge =
    warnings.length === 0
      ? '🟢 <b>ЧИСТО</b> (UTF-8 без BOM, JSON валиден, скобки <code>{}</code> сбалансированы, 0 внешних URL/@import/JS)'
      : `🟡 <b>ЧИСТО С ЗАМЕТКАМИ (${warnings.length})</b>:\n` +
        warnings.map((w) => `  • ${escapeHtml(w)}`).join('\n');

  const lines = [
    `📬 <b>Новая тема на модерацию</b> <code>#${escapeHtml(subId)}</code>`,
    '',
    `🎨 <b>Название:</b> ${escapeHtml(catalogEntry.title)}`,
    `🔗 <b>Slug:</b> <code>${escapeHtml(catalogEntry.slug)}</code> (v${escapeHtml(catalogEntry.version)})`,
    `👤 <b>Автор:</b> ${escapeHtml(catalogEntry.author.name)} (${escapeHtml(catalogEntry.author.handle)}) [TG ID: <code>${escapeHtml(submitter.id)}</code>]`,
  ];

  if (catalogEntry.author?.url) {
    const chSuffix = catalogEntry.author.channelTitle
      ? ` (@${escapeHtml(catalogEntry.author.channelTitle.replace(/^@/, ''))})`
      : '';
    lines.push(`📢 <b>ТГК / Канал:</b> ${escapeHtml(catalogEntry.author.url)}${chSuffix}`);
  }

  if (catalogEntry.description) {
    lines.push(`📝 <b>Описание:</b> ${escapeHtml(catalogEntry.description)}`);
  }
  if (catalogEntry.series) {
    lines.push(
      `🗂 <b>Серия:</b> ${escapeHtml(catalogEntry.series.title)} — ${escapeHtml(catalogEntry.series.variantLabel)}`,
    );
  }

  lines.push(`🏷 <b>Стили:</b> ${escapeHtml(styleNames)}`);
  if (suggestedCategory) {
    lines.push(
      `<b>💡 Креатор предложил добавить новую категорию: «${escapeHtml(suggestedCategory)}»</b>`,
    );
  }
  lines.push(
    `🎨 <b>Цвета:</b> ${escapeHtml(colorNames)}`,
    `🎯 <b>Палитра:</b> <code>${escapeHtml((catalogEntry.palette || []).join(' '))}</code>`,
    `✨ <b>Фичи:</b> ${escapeHtml(featureTags)}`,
    `📦 <b>Размер:</b> пакет ${escapeHtml(formatBytes(securitySummary.totalSizeBytes))} (CSS: ${escapeHtml(formatBytes(securitySummary.cssLengthBytes))}, локальных url: ${securitySummary.cssUrlCount})`,
    '',
    `🛡 <b>Автопроверка безопасности:</b>\n${secBadge}`,
  );

  return lines.join('\n');
}

/**
 * Создаёт экземпляр Telegram-бота приёма и модерации тем.
 */
export function createModerationBot(
  config,
  { publisher = null, telegramApi = null, fetchImpl = globalThis.fetch } = {},
) {
  const tg =
    telegramApi || new TelegramApiClient(config.telegram.token, { fetchImpl });
  const pub = publisher || createPublisher(config, { fetchImpl });

  const submissionsDir = path.join(config.dataDir, 'submissions');
  const bugsDir = path.join(config.dataDir, 'bugs');
  const runtimeAdminFile = path.join(config.dataDir, 'admin.json');
  const drafts = new Map(); // userId -> theme draft state
  const bugDrafts = new Map(); // userId -> bug report draft state
  const adminPrompts = new Map(); // adminUserId -> { action: 'revise' | 'reject' | 'bug_reply', subId?, bugId?, cardChatId, cardMessageId }

  let pollingAbort = null;
  let lastUpdateId = 0;

  let runtimeAdminIds = [];
  try {
    if (fs.existsSync(runtimeAdminFile)) {
      const parsed = JSON.parse(fs.readFileSync(runtimeAdminFile, 'utf8'));
      if (Array.isArray(parsed?.adminIds)) {
        runtimeAdminIds = parsed.adminIds.map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x));
      }
    }
  } catch {
    runtimeAdminIds = [];
  }

  function getAllAdminIds() {
    return [...new Set([...(config.telegram.adminIds || []), ...runtimeAdminIds])];
  }

  function getPrimaryAdminId() {
    return config.telegram.primaryAdminId || runtimeAdminIds[0] || '';
  }

  function isAdmin(userId) {
    return getAllAdminIds().includes(String(userId));
  }

  async function getAvailableCategories() {
    if (typeof pub.getKnownCategories === 'function') {
      return pub.getKnownCategories();
    }
    return mergeKnownCategories([]);
  }

  function parseAuthorInput(rawInput, fromUser) {
    const trimmed = String(rawInput || '').trim().slice(0, 90);
    if (!trimmed) return null;

    if (trimmed.includes('|')) {
      const [namePart, handlePart] = trimmed.split('|').map((s) => s.trim());
      const cleanHandleRaw = (handlePart || namePart).replace(/^@+/, '').slice(0, 50);
      const handle = /^[A-Za-z0-9_.-]{2,50}$/.test(cleanHandleRaw)
        ? `@${cleanHandleRaw}`
        : `@${slugify(cleanHandleRaw, 'creator').replace(/-/g, '_')}`;
      const name = (namePart || cleanHandleRaw).replace(/^@+/, '').slice(0, 60) || handle.slice(1);
      return { authorName: name, authorHandle: handle };
    }

    if (trimmed.startsWith('@')) {
      const cleanHandle = trimmed.slice(0, 50);
      return {
        authorHandle: cleanHandle,
        authorName: cleanHandle.replace(/^@+/, '').slice(0, 60) || 'Creator',
      };
    }

    if (/^[A-Za-z0-9_.-]{2,40}$/.test(trimmed)) {
      return {
        authorName: trimmed,
        authorHandle: `@${trimmed}`,
      };
    }

    const fallbackHandle = fromUser?.username
      ? `@${fromUser.username}`
      : `@${slugify(trimmed, 'creator').replace(/-/g, '_')}`;
    return {
      authorName: trimmed.slice(0, 60),
      authorHandle: fallbackHandle.slice(0, 50),
    };
  }

  function formatDraftAuthorDisplay(draft) {
    const name = String(draft.authorName || '').trim();
    const handle = String(draft.authorHandle || '').trim();
    if (name && handle && name.toLowerCase() !== handle.replace(/^@/, '').toLowerCase()) {
      return `${name} (${handle})`;
    }
    return handle || name || '';
  }

  function createEmptyDraft(fromUser, seedMeta = null, seedSuggestedCategory = '') {
    const hasSeedAuthor = Boolean(seedMeta?.author?.handle || seedMeta?.author?.name);
    const seedUrl = seedMeta?.author?.url || '';
    return {
      step: 'choose_mode',
      entryMode: 'steps',
      title: seedMeta?.title || '',
      description: seedMeta?.description || '',
      authorHandle:
        seedMeta?.author?.handle || (fromUser?.username ? `@${fromUser.username}` : ''),
      authorName: seedMeta?.author?.name || fromUser?.first_name || '',
      authorEntered: hasSeedAuthor,
      authorUrl: seedUrl,
      authorChannelTitle: seedMeta?.author?.channelTitle || '',
      channelSkipped: false,
      styles: Array.isArray(seedMeta?.styles) ? [...seedMeta.styles] : ['art'],
      suggestedCategory: sanitizeSuggestedCategory(
        seedSuggestedCategory || seedMeta?.suggestedCategory || '',
      ),
      colors: Array.isArray(seedMeta?.colors) ? [...seedMeta.colors] : ['dark'],
      animated: Boolean(seedMeta?.features?.animated),
      stTheme: null,
      stThemeRawBytes: 0,
      previewDesktopBuf: null,
      previewMobileBuf: null,
      previewMobileSkipped: false,
      wallpaperDesktopBuf: null,
      wallpaperDesktopSkipped: false,
      wallpaperMobileBuf: null,
    };
  }

  function getPreviousWizardStep(step) {
    switch (step) {
      case 'await_title':
        return 'choose_mode';
      case 'await_author':
        return 'await_title';
      case 'await_author_channel':
        return 'await_author';
      case 'await_styles':
        return 'await_author_channel';
      case 'await_custom_category':
        return 'await_styles';
      case 'await_colors':
        return 'await_styles';
      case 'await_flags':
        return 'await_colors';
      case 'await_preview_desktop':
      case 'await_preview_desktop_after_pack':
        return 'await_flags';
      case 'await_preview_mobile':
        return 'await_preview_desktop';
      case 'await_preview_mobile_after_pack':
        return 'await_preview_desktop_after_pack';
      case 'await_theme_json':
        return 'await_preview_mobile';
      case 'await_wallpaper_desktop':
        return 'await_theme_json';
      case 'await_wallpaper_mobile':
        return 'await_wallpaper_desktop';
      default:
        return null;
    }
  }

  function getNextWizardStep(draft) {
    switch (draft.step) {
      case 'choose_mode':
        return 'await_title';
      case 'await_title':
        return draft.title ? 'await_author' : null;
      case 'await_author':
        return draft.authorName || draft.authorHandle ? 'await_author_channel' : null;
      case 'await_author_channel':
        return 'await_styles';
      case 'await_styles':
        return 'await_colors';
      case 'await_colors':
        return 'await_flags';
      case 'await_flags':
        return draft.entryMode === 'pack_missing_preview'
          ? 'await_preview_desktop_after_pack'
          : 'await_preview_desktop';
      case 'await_preview_desktop':
        return draft.previewDesktopBuf ? 'await_preview_mobile' : null;
      case 'await_preview_desktop_after_pack':
        return draft.previewDesktopBuf ? 'await_preview_mobile_after_pack' : null;
      case 'await_preview_mobile':
        return 'await_theme_json';
      case 'await_preview_mobile_after_pack':
        return 'FINALIZE';
      case 'await_theme_json':
        return draft.stTheme ? 'await_wallpaper_desktop' : null;
      case 'await_wallpaper_desktop':
        return 'await_wallpaper_mobile';
      case 'await_wallpaper_mobile':
        return 'FINALIZE';
      default:
        return null;
    }
  }

  async function sendOrEditStepMessage(chatId, text, replyMarkup, editMessageId = null) {
    if (editMessageId) {
      try {
        await tg.editMessageText({
          chatId,
          messageId: editMessageId,
          text,
          replyMarkup,
        });
        return;
      } catch {
        // Если редактирование невозможно (например, после медиа-сообщения), отправляем новое
      }
    }
    await tg.sendMessage({
      chatId,
      text,
      replyMarkup,
    });
  }

  async function renderBugStep(chatId, bDraft, { editMessageId = null, prefixNotice = '' } = {}) {
    const prefix = prefixNotice ? `${prefixNotice}\n\n` : '';
    if (bDraft.step === 'choose_project') {
      const savedHint = bDraft.projectLabel
        ? `\n\n📌 <i>Сейчас указано:</i> <b>${escapeHtml(bDraft.projectLabel)}</b> — выбери другой проект или нажми «Далее ➡️»`
        : '';
      await sendOrEditStepMessage(
        chatId,
        `${prefix}🐞 <b>Баг-репорт / обратная связь для Sloppy</b>\n\nШаг 1: выбери расширение или проект, с которым возникла проблема:${savedHint}`,
        buildBugProjectKeyboard(bDraft),
        editMessageId,
      );
      return;
    }

    const hasContent = bDraft.texts.length > 0 || bDraft.attachments.length > 0;
    let savedHint = '';
    if (hasContent) {
      const joined = bDraft.texts.join(' ').replace(/\s+/g, ' ').trim();
      const snippet = joined
        ? `«${escapeHtml(joined.slice(0, 90))}${joined.length > 90 ? '…' : ''}»`
        : 'без текста';
      savedHint = `\n\n📌 <i>Сейчас указано:</i> ${snippet} (вложений: ${bDraft.attachments.length}/5) — отправь новое дополнение или нажми «📨 Отправить отчёт»`;
    }

    const promptHtml =
      `${prefix}🐞 <b>Проект: ${escapeHtml(bDraft.projectLabel)}</b>\n\n` +
      'Шаг 2: опиши проблему (что пошло не так, шаги воспроизведения) и при необходимости прикрепи <b>скриншот</b> или <b>файл лога</b> (<code>.txt</code> / <code>.json</code> / фото).\n\n' +
      `Когда всё готово, нажми <b>«📨 Отправить отчёт»</b>.${savedHint}`;

    await sendOrEditStepMessage(
      chatId,
      promptHtml,
      buildBugCollectKeyboard(hasContent),
      editMessageId,
    );
  }

  async function renderWizardStep(
    chatId,
    fromUser,
    draft,
    { editMessageId = null, prefixNotice = '' } = {},
  ) {
    const prefix = prefixNotice ? `${prefixNotice}\n\n` : '';
    const navBackCancelRow = [
      { text: '⬅ Назад', callback_data: 'wiz:back' },
      { text: '✖️ Отмена', callback_data: 'wiz:cancel' },
    ];

    if (draft.step === 'choose_mode') {
      const savedHint = draft.title
        ? `\n\n📌 <i>Сейчас указано в черновике:</i> <b>${escapeHtml(draft.title)}</b> — нажми «✍️ Заполнить по шагам», чтобы продолжить`
        : '';
      await sendOrEditStepMessage(
        chatId,
        `${prefix}🎨 <b>Предложить тему в «Тематека · Themateka» (SillyTavern)</b>\n\n` +
          'Выбери удобный способ:\n' +
          '1️⃣ <b>Одним файлом</b> — просто отправь сюда готовый <code>theme-pack.json</code> (из вкладки «Предложить тему» в расширении) или <code>.zip</code> архив.\n' +
          `2️⃣ <b>По шагам</b> — нажми кнопку ниже, и я спрошу название, твой ник и ссылку на ТГК, категории, цвета, превьюшки и JSON темы.${savedHint}`,
        {
          inline_keyboard: [
            [{ text: '✍️ Заполнить по шагам', callback_data: 'wiz:start_steps' }],
            navBackCancelRow,
          ],
        },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_title') {
      const savedVal = draft.title
        ? `${escapeHtml(draft.title)}${draft.description ? ` | ${escapeHtml(draft.description)}` : ''}`
        : '';
      const savedHint = savedVal
        ? `\n\n📌 <i>Сейчас указано:</i> <b>${savedVal}</b> — отправь новое или нажми Далее`
        : '';
      const rows = [];
      if (draft.title) {
        rows.push([{ text: 'Далее ➡️', callback_data: 'wiz:next' }]);
      }
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 1: напиши <b>название твоей темы</b>.\n` +
          '<i>Подсказка: через вертикальную черту можно сразу добавить короткое описание, например:</i>\n' +
          `<code>Туманный рассвет | Мягкая тёмная тема без лишнего шума</code>${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_author') {
      const savedAuthor = draft.authorEntered ? formatDraftAuthorDisplay(draft) : '';
      const savedHint = savedAuthor
        ? `\n\n📌 <i>Сейчас указано:</i> <b>${escapeHtml(savedAuthor)}</b> — отправь новое или нажми Далее`
        : '';
      const rows = [];
      if (fromUser?.username) {
        rows.push([
          {
            text: `👤 Использовать @${fromUser.username}`,
            callback_data: 'wiz:use_tg_handle',
          },
        ]);
      }
      if (savedAuthor) {
        rows.push([{ text: 'Далее ➡️', callback_data: 'wiz:next' }]);
      }
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 2: укажи <b>отображаемое имя или ник автора</b> (<code>@ник</code> или название креатора) для карточки в витрине:${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_author_channel') {
      let savedHint = '';
      if (draft.authorUrl) {
        savedHint = `\n\n📌 <i>Сейчас указано:</i> <code>${escapeHtml(draft.authorUrl)}</code> — отправь новое или нажми Далее / Пропустить`;
      } else if (draft.channelSkipped) {
        savedHint = '\n\n📌 <i>Сейчас указано:</i> <i>без канала</i> — отправь новое или нажми Пропустить';
      }
      const rows = [];
      if (draft.authorUrl) {
        rows.push([{ text: 'Далее ➡️', callback_data: 'wiz:next' }]);
      }
      rows.push([{ text: '⏭ Пропустить (нет канала)', callback_data: 'wiz:skip_channel' }]);
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 3: <b>ТГ-канал / группа автора (ТГК)</b>\n\n` +
          `Отправь ссылку на твой Telegram-канал / группу (например <code>https://t.me/...</code> или <code>@канал</code>), чтобы в Тематеке на карточке твоей темы появилась кнопка перехода в твой ТГК!${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_styles') {
      const availableCats = await getAvailableCategories();
      const selectedNames = (draft.styles || [])
        .map((id) => availableCats.find((c) => c.id === id)?.label || id)
        .join(', ');
      const customHint = draft.suggestedCategory
        ? `\n💡 <i>Предложена своя категория:</i> <b>«${escapeHtml(draft.suggestedCategory)}»</b>`
        : '';
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 4: отметь подходящие <b>категории стиля</b> (можно несколько) или нажми «➕ Предложить свою категорию»:\n\n` +
          `📌 <i>Сейчас указано:</i> <b>${escapeHtml(selectedNames || 'не выбрано')}</b>${customHint}`,
        buildStyleKeyboard(draft.styles, availableCats, draft.suggestedCategory),
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_custom_category') {
      const savedHint = draft.suggestedCategory
        ? `\n\n📌 <i>Сейчас указано:</i> <b>«${escapeHtml(draft.suggestedCategory)}»</b> — отправь новое название или вернись назад`
        : '';
      const rows = [];
      if (draft.suggestedCategory) {
        rows.push([
          {
            text: '🗑 Убрать предложенную категорию',
            callback_data: 'wiz:clear_suggest_cat',
          },
        ]);
      }
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}💡 <b>Предложить свою категорию</b>\n\n` +
          `Напиши название новой категории для Тематеки (до 40 символов, например: <code>Нуар / Детектив</code>). Модератор увидит твоё предложение и сможет добавить категорию в витрину в 1 клик!${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_colors') {
      const colorNames = (draft.colors || [])
        .map((id) => COLOR_LABELS.find(([k]) => k === id)?.[1] || id)
        .join(', ');
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 5: выбери <b>основные цвета темы</b> (для фильтра по свотчам в витрине):\n\n` +
          `📌 <i>Сейчас указано:</i> <b>${escapeHtml(colorNames || 'не выбрано')}</b>`,
        buildColorKeyboard(draft.colors),
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_flags') {
      const flagsSummary = [
        draft.animated ? 'С CSS-анимациями' : 'Без анимаций',
        ...(draft.styles?.includes('minimalism') ? ['Минимализм'] : []),
      ].join(', ');
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 6: отметь простые теги темы (есть ли в CSS анимации и относится ли тема к минимализму):\n\n` +
          `📌 <i>Сейчас указано:</i> <b>${escapeHtml(flagsSummary)}</b>`,
        buildFeatureFlagsKeyboard(draft),
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_preview_desktop' || draft.step === 'await_preview_desktop_after_pack') {
      const savedHint = draft.previewDesktopBuf
        ? `\n\n📌 <i>Сейчас указано:</i> <b>загружено (${escapeHtml(formatBytes(draft.previewDesktopBuf.length))})</b> — отправь новое или нажми Далее`
        : '';
      const rows = [];
      if (draft.previewDesktopBuf) {
        rows.push([{ text: 'Далее ➡️', callback_data: 'wiz:next' }]);
      }
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 7: пришли <b>превью темы на ПК</b> (горизонтальный скриншот <code>16:9</code>, как фото или файл PNG/JPG/WebP):${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_preview_mobile' || draft.step === 'await_preview_mobile_after_pack') {
      let savedHint = '';
      if (draft.previewMobileBuf) {
        savedHint = `\n\n📌 <i>Сейчас указано:</i> <b>загружено (${escapeHtml(formatBytes(draft.previewMobileBuf.length))})</b> — отправь новое или нажми Далее / Пропустить`;
      } else if (draft.previewMobileSkipped) {
        savedHint = '\n\n📌 <i>Сейчас указано:</i> <i>пропущено (только ПК)</i> — отправь новое или нажми Пропустить';
      }
      const rows = [];
      if (draft.previewMobileBuf) {
        rows.push([{ text: 'Далее ➡️', callback_data: 'wiz:next' }]);
      }
      rows.push([{ text: '⏭ Пропустить мобильное превью', callback_data: 'wiz:skip_mobile_preview' }]);
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 8: пришли <b>превью с телефона</b> (<code>9:16</code>) или нажми «Пропустить», если тема только для ПК:${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_theme_json') {
      const savedHint = draft.stTheme
        ? `\n\n📌 <i>Сейчас указано:</i> <b>«${escapeHtml(draft.stTheme.name)}»</b> (${escapeHtml(formatBytes(draft.stThemeRawBytes))}) — отправь новое или нажми Далее`
        : '';
      const rows = [];
      if (draft.stTheme) {
        rows.push([{ text: 'Далее ➡️', callback_data: 'wiz:next' }]);
      }
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 9: отправь <b>JSON-файл темы SillyTavern</b> (<code>.json</code> документом):${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_wallpaper_desktop') {
      let savedHint = '';
      if (draft.wallpaperDesktopBuf) {
        savedHint = `\n\n📌 <i>Сейчас указано:</i> <b>обои ПК загружены (${escapeHtml(formatBytes(draft.wallpaperDesktopBuf.length))})</b> — отправь новое или нажми Далее / Отправить`;
      } else if (draft.wallpaperDesktopSkipped) {
        savedHint = '\n\n📌 <i>Сейчас указано:</i> <i>без обоев ПК</i> — отправь новое или нажми Пропустить';
      }
      const rows = [];
      if (draft.wallpaperDesktopBuf) {
        rows.push([{ text: 'Далее: мобильные обои ➡️', callback_data: 'wiz:next' }]);
        rows.push([{ text: '🗑 Убрать обои ПК', callback_data: 'wiz:clear_wp_desktop' }]);
        rows.push([{ text: '🚀 Отправить тему на модерацию', callback_data: 'wiz:finish_now' }]);
      } else {
        rows.push([{ text: '🚀 Без обоев — отправить на модерацию', callback_data: 'wiz:finish_now' }]);
        rows.push([{ text: '⏭ Пропустить обои ПК (к мобильным обоям)', callback_data: 'wiz:skip_wp_desktop' }]);
      }
      rows.push(navBackCancelRow);
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 10 (опционально): пришли картинку <b>обоев для ПК</b> (<code>16:9</code>) или сразу нажми кнопку отправки на модерацию:${savedHint}`,
        { inline_keyboard: rows },
        editMessageId,
      );
      return;
    }

    if (draft.step === 'await_wallpaper_mobile') {
      const savedHint = draft.wallpaperMobileBuf
        ? `\n\n📌 <i>Сейчас указано:</i> <b>мобильные обои загружены (${escapeHtml(formatBytes(draft.wallpaperMobileBuf.length))})</b> — отправь новое или нажми кнопку отправки`
        : '';
      await sendOrEditStepMessage(
        chatId,
        `${prefix}Шаг 11 (опционально): пришли картинку <b>мобильных обоев</b> (<code>9:16</code>) или сразу отправляй заявку:${savedHint}`,
        {
          inline_keyboard: [
            [{ text: '🚀 Отправить тему на модерацию', callback_data: 'wiz:finish_now' }],
            navBackCancelRow,
          ],
        },
        editMessageId,
      );
    }
  }

  async function saveSubmissionToDisk(subId, normalized, submitter) {
    const dir = path.join(submissionsDir, subId);
    await fsp.mkdir(dir, { recursive: true });

    const assetRefs = {};
    const savePart = async (key, assetObj) => {
      if (!assetObj?.buffer) return;
      const fname = assetObj.filename;
      await writeFileAtomic(path.join(dir, fname), assetObj.buffer);
      assetRefs[key] = { filename: fname, ext: assetObj.ext, mime: assetObj.mime || 'application/octet-stream' };
    };

    await savePart('themeJson', normalized.assets.themeJson);
    await savePart('previewDesktop', normalized.assets.previewDesktop);
    await savePart('previewMobile', normalized.assets.previewMobile);
    await savePart('wallpaperDesktop', normalized.assets.wallpaperDesktop);
    await savePart('wallpaperMobile', normalized.assets.wallpaperMobile);

    const record = {
      subId,
      status: 'pending',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      submitter: {
        id: String(submitter.id),
        chatId: String(submitter.chatId),
        username: submitter.username || '',
        firstName: submitter.firstName || '',
      },
      catalogEntry: normalized.catalogEntry,
      suggestedCategory: normalized.suggestedCategory || '',
      securitySummary: normalized.securitySummary,
      warnings: normalized.warnings || [],
      assetRefs,
      moderatorNote: '',
      publishedResult: null,
    };

    await writeFileAtomic(
      path.join(dir, 'submission.json'),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    return record;
  }

  async function loadSubmissionFromDisk(subId) {
    if (!/^s_[a-z0-9]{8,20}$/.test(subId)) return null;
    const dir = path.join(submissionsDir, subId);
    let record;
    try {
      const raw = await fsp.readFile(path.join(dir, 'submission.json'), 'utf8');
      record = JSON.parse(raw);
    } catch {
      return null;
    }

    const assets = {};
    for (const [key, ref] of Object.entries(record.assetRefs || {})) {
      const buf = await fsp.readFile(path.join(dir, ref.filename));
      assets[key] = { ...ref, buffer: buf };
    }
    return { record, assets };
  }

  async function updateSubmissionRecord(subId, patch) {
    const loaded = await loadSubmissionFromDisk(subId);
    if (!loaded) return null;
    const next = {
      ...loaded.record,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await writeFileAtomic(
      path.join(submissionsDir, subId, 'submission.json'),
      `${JSON.stringify(next, null, 2)}\n`,
    );
    return next;
  }

  async function listUserSubmissions(userId) {
    let entries;
    try {
      entries = await fsp.readdir(submissionsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const result = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      try {
        const raw = await fsp.readFile(path.join(submissionsDir, ent.name, 'submission.json'), 'utf8');
        const rec = JSON.parse(raw);
        if (String(rec.submitter?.id) === String(userId)) {
          result.push(rec);
        }
      } catch {
        // ignore broken folder
      }
    }
    return result.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async function countUserPending(userId) {
    const all = await listUserSubmissions(userId);
    return all.filter((r) => r.status === 'pending' || r.status === 'publishing').length;
  }

  async function saveBugTicketToDisk(bugId, draft, reporter) {
    const dir = path.join(bugsDir, bugId);
    await fsp.mkdir(dir, { recursive: true });

    const attachmentRefs = [];
    for (let i = 0; i < draft.attachments.length; i++) {
      const att = draft.attachments[i];
      const diskName = `att-${i + 1}-${sanitizeAttachmentName(att.filename, `file-${i + 1}.bin`)}`;
      await writeFileAtomic(path.join(dir, diskName), att.buffer);
      attachmentRefs.push({
        kind: att.kind,
        filename: att.filename,
        diskName,
        mime: att.mime,
        sizeBytes: att.buffer.length,
      });
    }

    const rawDesc = draft.texts.join('\n\n').trim();
    const description =
      rawDesc.slice(0, 3000) || '(Без текстового описания — см. прикреплённые вложения)';

    const ticket = {
      bugId,
      status: 'open',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      projectKey: draft.projectKey,
      projectLabel: draft.projectLabel,
      reporter: {
        id: String(reporter.id),
        chatId: String(reporter.chatId),
        username: reporter.username || '',
        firstName: reporter.firstName || '',
      },
      description,
      attachmentRefs,
      repliesCount: 0,
    };

    await writeFileAtomic(
      path.join(dir, 'ticket.json'),
      `${JSON.stringify(ticket, null, 2)}\n`,
    );
    return ticket;
  }

  async function loadBugTicketFromDisk(bugId) {
    if (!/^b_[a-z0-9]{6,20}$/.test(bugId)) return null;
    const dir = path.join(bugsDir, bugId);
    try {
      const raw = await fsp.readFile(path.join(dir, 'ticket.json'), 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  async function updateBugTicketRecord(bugId, patch) {
    const ticket = await loadBugTicketFromDisk(bugId);
    if (!ticket) return null;
    const next = {
      ...ticket,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await writeFileAtomic(
      path.join(bugsDir, bugId, 'ticket.json'),
      `${JSON.stringify(next, null, 2)}\n`,
    );
    return next;
  }

  async function listUserBugTickets(userId) {
    let entries;
    try {
      entries = await fsp.readdir(bugsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const result = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      try {
        const raw = await fsp.readFile(path.join(bugsDir, ent.name, 'ticket.json'), 'utf8');
        const rec = JSON.parse(raw);
        if (String(rec.reporter?.id) === String(userId)) {
          result.push(rec);
        }
      } catch {
        // ignore broken folder
      }
    }
    return result.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  async function countUserOpenBugs(userId) {
    const all = await listUserBugTickets(userId);
    return all.filter((t) => t.status === 'open' || t.status === 'in_progress').length;
  }

  async function dispatchBugReportToAdmin(ticket, attachments = []) {
    const adminId = getPrimaryAdminId();
    if (!adminId) {
      console.warn(
        `[bot] ADMIN_TELEGRAM_ID не задан — баг-репорт #${ticket.bugId} сохранён в ${bugsDir}, но карточка не отправлена`,
      );
      return;
    }

    const photos = attachments.filter((a) => a.kind === 'photo' && a.buffer);
    const docs = attachments.filter((a) => a.kind === 'document' && a.buffer);

    if (photos.length > 0) {
      const album = photos.map((p, idx) => ({
        buffer: p.buffer,
        mime: p.mime,
        filename: p.filename,
        ...(idx === 0
          ? {
              caption: `🖼 Скриншот к <b>#БАГ_РЕПОРТ</b> <code>#${escapeHtml(ticket.bugId)}</code> (${escapeHtml(ticket.projectLabel)})`,
            }
          : {}),
      }));
      await tg.sendMediaGroup({ chatId: adminId, photos: album }).catch((err) => {
        console.warn('[bot] Не удалось отправить скриншоты баг-репорта админу:', err.message);
      });
    }

    for (const doc of docs) {
      await tg
        .sendDocument({
          chatId: adminId,
          buffer: doc.buffer,
          filename: doc.filename,
          mime: doc.mime || 'text/plain',
          caption: `📎 Лог/файл к <b>#БАГ_РЕПОРТ</b> <code>#${escapeHtml(ticket.bugId)}</code>`,
        })
        .catch((err) => {
          console.warn('[bot] Не удалось прикрепить файл баг-репорта админу:', err.message);
        });
    }

    await tg.sendMessage({
      chatId: adminId,
      text: formatBugReportCardHtml(ticket),
      replyMarkup: buildBugAdminKeyboard(ticket.bugId, ticket.status),
    });
  }

  async function startBugReportFlow(chatId, fromUser) {
    const userId = String(fromUser.id);
    const maxOpenBugs = config.limits?.maxOpenBugsPerUser || 5;
    const openBugs = await countUserOpenBugs(userId);
    if (!isAdmin(userId) && openBugs >= maxOpenBugs) {
      await tg.sendMessage({
        chatId,
        text: `⏳ У тебя уже ${openBugs} открытых баг-репортов на рассмотрении. Дождись ответа или проверь статус через /my.`,
      });
      return;
    }

    const bDraft = {
      step: 'choose_project',
      projectKey: '',
      projectLabel: '',
      texts: [],
      attachments: [],
      followupBugId: '',
    };
    drafts.delete(userId);
    bugDrafts.set(userId, bDraft);

    await renderBugStep(chatId, bDraft);
  }

  async function handleBugDraftMessage(msg, bugDraft) {
    const chatId = msg.chat.id;
    const userId = String(msg.from.id);

    // Если пользователь отправляет дополнение к уже существующему тикету после ответа Sloppy:
    if (bugDraft.step === 'await_followup' && bugDraft.followupBugId) {
      const ticket = await loadBugTicketFromDisk(bugDraft.followupBugId);
      bugDrafts.delete(userId);
      if (!ticket || ticket.status === 'closed') {
        await tg.sendMessage({ chatId, text: 'Этот тикет уже закрыт. Создать новый отчёт: /bug' });
        return true;
      }
      const extraText = String(msg.text || msg.caption || '').trim().slice(0, 2500);
      if (!extraText) {
        bugDrafts.set(userId, bugDraft);
        await tg.sendMessage({
          chatId,
          text: 'Напиши текстовое сообщение для дополнения тикета:',
          replyMarkup: {
            inline_keyboard: [[{ text: '⬅ Назад', callback_data: 'bug:back' }]],
          },
        });
        return true;
      }
      const adminId = getPrimaryAdminId();
      if (adminId) {
        const handlePart = msg.from.username ? `@${escapeHtml(msg.from.username)}` : `ID ${escapeHtml(userId)}`;
        await tg.sendMessage({
          chatId: adminId,
          text:
            `💬 <b>Дополнение к #БАГ_РЕПОРТ</b> <code>#${escapeHtml(ticket.bugId)}</code>\n` +
            `🧩 <b>Проект:</b> ${escapeHtml(ticket.projectLabel)}\n` +
            `👤 <b>От:</b> ${handlePart} [TG ID: <code>${escapeHtml(userId)}</code>]\n\n` +
            escapeHtml(extraText),
          replyMarkup: buildBugAdminKeyboard(ticket.bugId, ticket.status),
        });
      }
      await tg.sendMessage({
        chatId,
        text: `✅ Дополнение к тикету <code>#${escapeHtml(ticket.bugId)}</code> передано!`,
      });
      return true;
    }

    if (bugDraft.step === 'choose_project') {
      await renderBugStep(chatId, bugDraft, {
        prefixNotice: 'Сначала выбери проект кнопкой ниже 👇',
      });
      return true;
    }

    const incomingText = String(msg.text || msg.caption || '').trim();
    if (incomingText) {
      const currentLen = bugDraft.texts.join('\n\n').length;
      if (currentLen < 3000) {
        bugDraft.texts.push(incomingText.slice(0, 3000 - currentLen));
      }
    }

    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      if (bugDraft.attachments.length >= 5) {
        await tg.sendMessage({
          chatId,
          text: '⚠️ К одному отчёту можно прикрепить максимум 5 файлов. Нажми «📨 Отправить отчёт»:',
          replyMarkup: buildBugCollectKeyboard(true),
        });
        return true;
      }
      const largest = msg.photo[msg.photo.length - 1];
      const { buffer } = await tg.downloadFile(largest.file_id, config.limits.maxPreviewBytes);
      const check = validateImageBuffer(buffer, {
        maxBytes: config.limits.maxPreviewBytes,
        label: 'Скриншот',
      });
      if (!check.ok) {
        await tg.sendMessage({ chatId, text: `⛔ ${escapeHtml(check.error)}` });
        return true;
      }
      bugDraft.attachments.push({
        kind: 'photo',
        filename: `screenshot-${bugDraft.attachments.length + 1}.${check.ext}`,
        mime: check.mime,
        buffer,
      });
    } else if (msg.document) {
      if (bugDraft.attachments.length >= 5) {
        await tg.sendMessage({
          chatId,
          text: '⚠️ К одному отчёту можно прикрепить максимум 5 файлов. Нажми «📨 Отправить отчёт»:',
          replyMarkup: buildBugCollectKeyboard(true),
        });
        return true;
      }
      const rawName = String(msg.document.file_name || 'log.txt');
      const ext = path.posix.extname(rawName).toLowerCase();
      if (!ALLOWED_BUG_DOC_EXTS.has(ext)) {
        await tg.sendMessage({
          chatId,
          text:
            '⛔ Для баг-репорта поддерживаются только скриншоты (<code>PNG/JPG/WebP</code>) и текстовые логи (<code>.txt</code>, <code>.json</code>, <code>.log</code>).',
        });
        return true;
      }

      const isImgExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext);
      const maxDocBytes = isImgExt ? config.limits.maxPreviewBytes : 2 * 1024 * 1024;
      let downloaded;
      try {
        downloaded = await tg.downloadFile(msg.document.file_id, maxDocBytes);
      } catch (err) {
        await tg.sendMessage({ chatId, text: `⛔ ${escapeHtml(err.message)}` });
        return true;
      }

      if (isImgExt) {
        const check = validateImageBuffer(downloaded.buffer, {
          maxBytes: maxDocBytes,
          label: 'Изображение',
        });
        if (!check.ok) {
          await tg.sendMessage({ chatId, text: `⛔ ${escapeHtml(check.error)}` });
          return true;
        }
        bugDraft.attachments.push({
          kind: 'photo',
          filename: sanitizeAttachmentName(rawName, `image-${bugDraft.attachments.length + 1}.${check.ext}`),
          mime: check.mime,
          buffer: downloaded.buffer,
        });
      } else {
        if (downloaded.buffer.includes(0)) {
          await tg.sendMessage({
            chatId,
            text: '⛔ Файл лога содержит бинарные нулевые байты. Пришли обычный текстовый <code>.txt</code> или <code>.json</code>.',
          });
          return true;
        }
        bugDraft.attachments.push({
          kind: 'document',
          filename: sanitizeAttachmentName(rawName, `log-${bugDraft.attachments.length + 1}${ext || '.txt'}`),
          mime: ext === '.json' ? 'application/json' : 'text/plain',
          buffer: downloaded.buffer,
        });
      }
    }

    const hasContent = bugDraft.texts.length > 0 || bugDraft.attachments.length > 0;
    if (!hasContent) {
      await tg.sendMessage({
        chatId,
        text: 'Опиши проблему текстом и/или прикрепи скриншот либо файл лога (<code>.txt</code> / <code>.json</code>):',
        replyMarkup: buildBugCollectKeyboard(false),
      });
      return true;
    }

    const totalChars = bugDraft.texts.join('\n\n').length;
    await tg.sendMessage({
      chatId,
      text:
        `✍️ <b>Добавлено в отчёт</b> (${escapeHtml(bugDraft.projectLabel)}): ` +
        `текст ${totalChars} симв., вложений ${bugDraft.attachments.length}/5.\n\n` +
        'Можешь дописать ещё деталей, прикрепить скриншот/лог или сразу нажать кнопку отправки:',
      replyMarkup: buildBugCollectKeyboard(true),
    });
    return true;
  }

  async function finalizeBugDraft(chatId, fromUser, bugDraft) {
    const userId = String(fromUser.id);
    const hasContent = bugDraft.texts.join('').trim().length > 0 || bugDraft.attachments.length > 0;
    if (!hasContent) {
      return false;
    }

    const bugId = `b_${crypto.randomBytes(4).toString('hex')}`;
    const reporter = {
      id: userId,
      chatId: String(chatId),
      username: fromUser.username || '',
      firstName: fromUser.first_name || '',
    };

    const attachmentsCopy = [...bugDraft.attachments];
    const ticket = await saveBugTicketToDisk(bugId, bugDraft, reporter);
    bugDrafts.delete(userId);

    await dispatchBugReportToAdmin(ticket, attachmentsCopy);

    await tg.sendMessage({
      chatId,
      text:
        `📨 <b>Баг-репорт <code>#${escapeHtml(bugId)}</code> отправлен!</b>\n\n` +
        `🧩 Проект: <b>${escapeHtml(ticket.projectLabel)}</b>\n` +
        'Спасибо за помощь! Когда Sloppy возьмёт тикет в работу или ответит, уведомление придёт прямо сюда в бота.',
    });
    return true;
  }

  async function dispatchToAdminModeration(record, assets) {
    const adminId = getPrimaryAdminId();
    if (!adminId) {
      console.warn(
        `[bot] ADMIN_TELEGRAM_ID не задан — заявка #${record.subId} сохранена в ${submissionsDir}, но карточка не отправлена`,
      );
      return;
    }

    // 1. Отправляем альбом превьюшек (ПК + телефон + обои, если есть)
    const album = [];
    if (assets.previewDesktop?.buffer) {
      album.push({
        buffer: assets.previewDesktop.buffer,
        mime: assets.previewDesktop.mime,
        filename: assets.previewDesktop.filename,
        caption: `🖥 Превью ПК — <b>${escapeHtml(record.catalogEntry.title)}</b> (${escapeHtml(record.catalogEntry.author.handle)})`,
      });
    }
    if (assets.previewMobile?.buffer) {
      album.push({
        buffer: assets.previewMobile.buffer,
        mime: assets.previewMobile.mime,
        filename: assets.previewMobile.filename,
        caption: '📱 Превью телефона',
      });
    }
    if (assets.wallpaperDesktop?.buffer) {
      album.push({
        buffer: assets.wallpaperDesktop.buffer,
        mime: assets.wallpaperDesktop.mime,
        filename: assets.wallpaperDesktop.filename,
        caption: '🖼 Обои ПК',
      });
    }
    if (assets.wallpaperMobile?.buffer) {
      album.push({
        buffer: assets.wallpaperMobile.buffer,
        mime: assets.wallpaperMobile.mime,
        filename: assets.wallpaperMobile.filename,
        caption: '🖼 Обои телефона',
      });
    }

    if (album.length > 0) {
      await tg.sendMediaGroup({ chatId: adminId, photos: album }).catch((err) => {
        console.warn('[bot] Не удалось отправить альбом превью админу:', err.message);
      });
    }

    // 2. Отправляем сам очищенный theme.json файлом на случай ручного осмотра
    if (assets.themeJson?.buffer) {
      await tg
        .sendDocument({
          chatId: adminId,
          buffer: assets.themeJson.buffer,
          filename: `${record.catalogEntry.slug}.theme.json`,
          caption: `📄 Проверенный JSON темы <code>${escapeHtml(record.catalogEntry.slug)}</code>`,
        })
        .catch((err) => {
          console.warn('[bot] Не удалось прикрепить theme.json админу:', err.message);
        });
    }

    // 3. Отправляем главную карточку модерации с кнопками одобрения / доработки / отклонения
    const availableCats = await getAvailableCategories();
    await tg.sendMessage({
      chatId: adminId,
      text: formatModerationCardHtml(record, availableCats),
      replyMarkup: buildModerationKeyboard(record.subId, record.suggestedCategory),
    });
  }

  async function finalizeSubmissionFromNormalized(chatId, fromUser, normalized) {
    if (!normalized.ok) {
      const errList = normalized.errors.map((e) => `• ${escapeHtml(e)}`).join('\n');
      await tg.sendMessage({
        chatId,
        text: `⛔ <b>Тема не прошла автоматическую проверку безопасности:</b>\n\n${errList}\n\nИсправь файл и отправь снова (или начни заново через /submit).`,
      });
      return false;
    }

    if (!normalized.assets.previewDesktop?.buffer) {
      // Если в theme-pack.json не было вшито превью ПК — переводим в дозагрузку превью (с возможностью нажать «⬅ Назад»)!
      const draft = createEmptyDraft(
        fromUser,
        normalized.catalogEntry,
        normalized.suggestedCategory || '',
      );
      draft.entryMode = 'pack_missing_preview';
      draft.stTheme = JSON.parse(normalized.assets.themeJson.buffer.toString('utf8'));
      draft.stThemeRawBytes = normalized.assets.themeJson.buffer.length;
      draft.wallpaperDesktopBuf = normalized.assets.wallpaperDesktop?.buffer || null;
      draft.wallpaperMobileBuf = normalized.assets.wallpaperMobile?.buffer || null;
      draft.step = 'await_preview_desktop_after_pack';
      drafts.set(String(fromUser.id), draft);

      await renderWizardStep(chatId, fromUser, draft, {
        prefixNotice:
          `✅ JSON темы <b>«${escapeHtml(normalized.catalogEntry.title)}»</b> успешно проверен!\n` +
          'В пакете не хватает скриншота превью для ПК (<code>16:9</code>).',
      });
      return false;
    }

    const subId = `s_${crypto.randomBytes(5).toString('hex')}`;
    const submitter = {
      id: String(fromUser.id),
      chatId: String(chatId),
      username: fromUser.username || '',
      firstName: fromUser.first_name || '',
    };

    const record = await saveSubmissionToDisk(subId, normalized, submitter);
    const loaded = await loadSubmissionFromDisk(subId);
    drafts.delete(String(fromUser.id));

    await dispatchToAdminModeration(record, loaded.assets);

    await tg.sendMessage({
      chatId,
      text:
        `🎉 <b>Заявка <code>#${escapeHtml(subId)}</code> отправлена на модерацию!</b>\n\n` +
        `🎨 Тема: <b>${escapeHtml(record.catalogEntry.title)}</b>\n` +
        `🛡 Автопроверка безопасности: <b>Пройдена</b>\n\n` +
        'Как только модератор нажмёт «Одобрить», я пришлю уведомление, и тема сразу появится в витрине! Статус своих заявок можно проверить командой /my.',
    });
    return true;
  }

  /**
   * Извлекает буфер изображения из сообщения Telegram (поддерживает и сжатое photo, и оригинал document).
   */
  async function extractImageFromMessage(msg, maxBytes) {
    if (Array.isArray(msg.photo) && msg.photo.length > 0) {
      const largest = msg.photo[msg.photo.length - 1];
      const { buffer } = await tg.downloadFile(largest.file_id, maxBytes);
      return buffer;
    }
    if (msg.document) {
      const { buffer } = await tg.downloadFile(msg.document.file_id, maxBytes);
      return buffer;
    }
    return null;
  }

  async function finalizeWizardDraft(chatId, fromUser, draft) {
    const availableCats = await getAvailableCategories();
    const normalized = normalizeAndValidateSubmission(
      {
        meta: {
          title: draft.title,
          description: draft.description,
          author: {
            name: draft.authorName || draft.authorHandle.replace(/^@/, ''),
            handle: draft.authorHandle,
            url: draft.authorUrl || '',
            ...(draft.authorChannelTitle ? { channelTitle: draft.authorChannelTitle } : {}),
          },
          styles: draft.styles,
          suggestedCategory: draft.suggestedCategory || '',
          colors: draft.colors,
          features: {
            animated: Boolean(draft.animated),
            minimalism: Boolean(draft.styles.includes('minimalism')),
            hasMobile: Boolean(draft.previewMobileBuf || draft.wallpaperMobileBuf),
          },
        },
        stTheme: draft.stTheme,
        stThemeRawBytes: draft.stThemeRawBytes,
        previewDesktopBuf: draft.previewDesktopBuf,
        previewMobileBuf: draft.previewMobileBuf,
        wallpaperDesktopBuf: draft.wallpaperDesktopBuf,
        wallpaperMobileBuf: draft.wallpaperMobileBuf,
        submitterTelegram: {
          id: fromUser.id,
          username: fromUser.username,
          firstName: fromUser.first_name,
        },
        allowOwnerCapabilities: false,
        extraAllowedStyles: availableCats.map((c) => c.id),
      },
      config.limits,
    );

    await finalizeSubmissionFromNormalized(chatId, fromUser, normalized);
  }

  async function deliverAdminBugReply(adminChatId, ticket, replyText, { cardChatId = null, cardMessageId = null } = {}) {
    if (ticket.status === 'closed') {
      await tg.sendMessage({
        chatId: adminChatId,
        text: `⚠️ Тикет <code>#${escapeHtml(ticket.bugId)}</code> уже закрыт.`,
      });
      return true;
    }

    const updated = await updateBugTicketRecord(ticket.bugId, {
      status: ticket.status === 'open' ? 'in_progress' : ticket.status,
      repliesCount: (ticket.repliesCount || 0) + 1,
    });

    await tg
      .sendMessage({
        chatId: ticket.reporter.chatId,
        text:
          `🦊 <b>Помощница Sloppy — ответ по репорту <code>#${escapeHtml(ticket.bugId)}</code></b> (${escapeHtml(ticket.projectLabel)}):\n\n` +
          `«${escapeHtml(replyText)}»\n\n` +
          '<i>Если нужно уточнить детали по этому тикету — нажми кнопку ниже:</i>',
        replyMarkup: {
          inline_keyboard: [
            [
              {
                text: '💬 Ответить по тикету',
                callback_data: `bug:followup:${ticket.bugId}`,
              },
            ],
          ],
        },
      })
      .catch(() => {});

    if (cardChatId && cardMessageId && updated) {
      await tg
        .editMessageText({
          chatId: cardChatId,
          messageId: cardMessageId,
          text:
            `${formatBugReportCardHtml(updated)}\n\n` +
            `💬 <b>Отправлен ответ автору</b> (всего ответов: ${updated.repliesCount})`,
          replyMarkup: buildBugAdminKeyboard(updated.bugId, updated.status),
        })
        .catch(() => {});
    }

    await tg.sendMessage({
      chatId: adminChatId,
      text: `✅ Ответ доставлен автору репорта <code>#${escapeHtml(ticket.bugId)}</code> от лица бота-помощника.`,
    });
    return true;
  }

  async function handleAdminTextPrompt(msg) {
    const adminId = String(msg.from.id);
    const text = String(msg.text || '').trim();
    if (!text) return false;

    let pendingPrompt = adminPrompts.get(adminId);

    // Поддержка прямого свайп-реплая Слоппи на карточку #БАГ_РЕПОРТ без предварительного клика по кнопке
    if (!pendingPrompt && msg.reply_to_message) {
      const repliedText = String(msg.reply_to_message.text || msg.reply_to_message.caption || '');
      const bugMatch = repliedText.match(/#(b_[a-f0-9]{6,20})\b/);
      if (bugMatch && repliedText.includes('#БАГ_РЕПОРТ')) {
        pendingPrompt = {
          action: 'bug_reply',
          bugId: bugMatch[1],
          cardChatId: msg.chat.id,
          cardMessageId: msg.reply_to_message.message_id,
        };
      }
    }

    if (!pendingPrompt) return false;

    if (text === '/cancel') {
      adminPrompts.delete(adminId);
      await tg.sendMessage({ chatId: msg.chat.id, text: 'Действие модерации отменено.' });
      return true;
    }

    if (pendingPrompt.action === 'bug_reply') {
      adminPrompts.delete(adminId);
      const ticket = await loadBugTicketFromDisk(pendingPrompt.bugId);
      if (!ticket) {
        await tg.sendMessage({ chatId: msg.chat.id, text: 'Тикет баг-репорта не найден на диске.' });
        return true;
      }
      return deliverAdminBugReply(msg.chat.id, ticket, text, {
        cardChatId: pendingPrompt.cardChatId,
        cardMessageId: pendingPrompt.cardMessageId,
      });
    }

    const loaded = await loadSubmissionFromDisk(pendingPrompt.subId);
    adminPrompts.delete(adminId);

    if (!loaded) {
      await tg.sendMessage({ chatId: msg.chat.id, text: 'Заявка не найдена на диске.' });
      return true;
    }

    const { record } = loaded;
    if (pendingPrompt.action === 'revise') {
      await updateSubmissionRecord(record.subId, {
        status: 'needs_revision',
        moderatorNote: text,
      });

      await tg
        .sendMessage({
          chatId: record.submitter.chatId,
          text:
            `💬 <b>Тема «${escapeHtml(record.catalogEntry.title)}» отправлена на доработку</b> (<code>#${escapeHtml(record.subId)}</code>)\n\n` +
            `<b>Комментарий модератора:</b>\n«${escapeHtml(text)}»\n\n` +
            'Исправь замечания и нажми кнопку ниже, чтобы отправить обновлённую версию без повторного ввода тегов:',
          replyMarkup: {
            inline_keyboard: [
              [
                {
                  text: '🔄 Отправить доработанную версию',
                  callback_data: `rev:resume:${record.subId}`,
                },
              ],
            ],
          },
        })
        .catch(() => {});

      if (pendingPrompt.cardMessageId) {
        const availableCats = await getAvailableCategories();
        await tg
          .editMessageText({
            chatId: pendingPrompt.cardChatId,
            messageId: pendingPrompt.cardMessageId,
            text: `${formatModerationCardHtml(record, availableCats)}\n\n💬 <b>СТАТУС: Отправлено на доработку</b>\n<i>Комментарий: ${escapeHtml(text)}</i>`,
          })
          .catch(() => {});
      }

      await tg.sendMessage({
        chatId: msg.chat.id,
        text: `✅ Комментарий отправлен автору ${escapeHtml(record.catalogEntry.author.handle)}.`,
      });
      return true;
    }

    if (pendingPrompt.action === 'reject') {
      await updateSubmissionRecord(record.subId, {
        status: 'rejected',
        moderatorNote: text,
      });

      await tg
        .sendMessage({
          chatId: record.submitter.chatId,
          text:
            `❌ <b>Заявка «${escapeHtml(record.catalogEntry.title)}» (<code>#${escapeHtml(record.subId)}</code>) отклонена.</b>\n\n` +
            `Причина: ${escapeHtml(text)}`,
        })
        .catch(() => {});

      if (pendingPrompt.cardMessageId) {
        const availableCats = await getAvailableCategories();
        await tg
          .editMessageText({
            chatId: pendingPrompt.cardChatId,
            messageId: pendingPrompt.cardMessageId,
            text: `${formatModerationCardHtml(record, availableCats)}\n\n❌ <b>СТАТУС: Отклонено</b>\n<i>Причина: ${escapeHtml(text)}</i>`,
          })
          .catch(() => {});
      }

      await tg.sendMessage({
        chatId: msg.chat.id,
        text: `❌ Заявка <code>#${escapeHtml(record.subId)}</code> отклонена, автор уведомлён.`,
      });
      return true;
    }

    return false;
  }

  async function startSubmitFlow(chatId, fromUser) {
    const pendingCount = await countUserPending(fromUser.id);
    if (!isAdmin(fromUser.id) && pendingCount >= config.limits.maxPendingPerUser) {
      await tg.sendMessage({
        chatId,
        text: `⏳ У тебя уже есть ${pendingCount} тем на рассмотрении. Дождись ответа модератора (проверить статус: /my).`,
      });
      return;
    }

    bugDrafts.delete(String(fromUser.id));
    const draft = createEmptyDraft(fromUser);
    drafts.set(String(fromUser.id), draft);

    await renderWizardStep(chatId, fromUser, draft);
  }

  async function handleDocumentUploadInAnyMode(msg, draft) {
    const doc = msg.document;
    const fileName = String(doc.file_name || '').toLowerCase();
    const chatId = msg.chat.id;
    const fromUser = msg.from;
    const availableCats = await getAvailableCategories();
    const extraAllowedStyles = availableCats.map((c) => c.id);

    if (fileName.endsWith('.zip')) {
      const { buffer } = await tg.downloadFile(doc.file_id, config.limits.maxPackBytes);
      const parsed = parseThemeZipBuffer(buffer, {
        limits: config.limits,
        submitterTelegram: {
          id: fromUser.id,
          username: fromUser.username,
          firstName: fromUser.first_name,
        },
        extraAllowedStyles,
      });
      await finalizeSubmissionFromNormalized(chatId, fromUser, parsed);
      return true;
    }

    if (fileName.endsWith('.json')) {
      const { buffer } = await tg.downloadFile(doc.file_id, config.limits.maxPackBytes);

      // Если автор сейчас на шаге загрузки theme.json в пошаговом мастере:
      if (draft && draft.step === 'await_theme_json') {
        const jsonCheck = parseSafeJsonBuffer(buffer, {
          maxBytes: config.limits.maxThemeJsonBytes,
          label: doc.file_name || 'theme.json',
        });
        if (!jsonCheck.ok) {
          await renderWizardStep(chatId, fromUser, draft, {
            prefixNotice: `⛔ <b>Файл отклонён:</b>\n${jsonCheck.errors.map((e) => `• ${escapeHtml(e)}`).join('\n')}`,
          });
          return true;
        }
        const stObj = jsonCheck.data.stTheme || jsonCheck.data;
        const audit = auditStThemeObject(stObj);
        if (!audit.ok) {
          await renderWizardStep(chatId, fromUser, draft, {
            prefixNotice:
              `⛔ <b>Тема не прошла проверку безопасности CSS/JSON:</b>\n` +
              `${audit.errors.map((e) => `• ${escapeHtml(e)}`).join('\n')}\n` +
              'Исправь указанные строки и отправь обновлённый <code>.json</code> (все предыдущие шаги сохранены!):',
          });
          return true;
        }

        draft.stTheme = stObj;
        draft.stThemeRawBytes = buffer.length;
        draft.step = 'await_wallpaper_desktop';
        await renderWizardStep(chatId, fromUser, draft, {
          prefixNotice: `✅ JSON темы <b>«${escapeHtml(stObj.name)}»</b> чист (UTF-8 без BOM, 0 внешних URL/@import/JS)!`,
        });
        return true;
      }

      // Иначе пробуем разобрать как готовый theme-pack.json (или голый ST theme.json)
      const parsedPack = parseThemePackBuffer(buffer, {
        limits: config.limits,
        submitterTelegram: {
          id: fromUser.id,
          username: fromUser.username,
          firstName: fromUser.first_name,
        },
        extraAllowedStyles,
      });

      if (parsedPack.isBareStTheme) {
        if (!parsedPack.ok) {
          await tg.sendMessage({
            chatId,
            text: `⛔ <b>JSON темы не прошёл автопроверку безопасности:</b>\n${parsedPack.errors.map((e) => `• ${escapeHtml(e)}`).join('\n')}`,
          });
          return true;
        }
        // Подхватываем голый theme.json и плавно переводим в мастер за превьюшками и тегами!
        const newDraft = createEmptyDraft(fromUser);
        newDraft.entryMode = 'bare_json';
        newDraft.stTheme = parsedPack.stTheme;
        newDraft.stThemeRawBytes = buffer.length;
        newDraft.title = parsedPack.stTheme.name;
        newDraft.step = 'await_author';
        drafts.set(String(fromUser.id), newDraft);

        await renderWizardStep(chatId, fromUser, newDraft, {
          prefixNotice: `✅ Принят и проверен JSON темы <b>«${escapeHtml(parsedPack.stTheme.name)}»</b>!`,
        });
        return true;
      }

      await finalizeSubmissionFromNormalized(chatId, fromUser, parsedPack);
      return true;
    }

    return false;
  }

  async function handleMessage(msg) {
    if (!msg?.from || !msg?.chat) return;
    const chatId = msg.chat.id;
    const userId = String(msg.from.id);
    const text = String(msg.text || '').trim();

    // Сначала проверяем, не вводит ли админ комментарий к модерации или ответ на #БАГ_РЕПОРТ (включая прямой реплай)
    if (isAdmin(userId) && (adminPrompts.has(userId) || msg.reply_to_message) && text && !text.startsWith('/')) {
      const handled = await handleAdminTextPrompt(msg);
      if (handled) return;
    }
    if (isAdmin(userId) && adminPrompts.has(userId) && text === '/cancel') {
      const handled = await handleAdminTextPrompt(msg);
      if (handled) return;
    }

    if (text === '/start' || text === '/help') {
      const adminBanner = isAdmin(userId)
        ? '👑 <b>Привет, Sloppy! Ты распознана как администратор «Тематека · Themateka».</b>\n\n'
        : '';
      await tg.sendMessage({
        chatId,
        text:
          adminBanner +
          '🦊 <b>Привет! Я Помощница Sloppy — фамильяр витрины «Тематека · Themateka» для SillyTavern.</b>\n\n' +
          'Выбери нужное действие на кнопках ниже:\n' +
          '• 🎨 /submit — предложить свою тему в <b>Тематеку</b> (готовым <code>theme-pack.json</code> / <code>.zip</code> или по шагам)\n' +
          '• 🐞 /bug — отправить баг-репорт или фидбек по расширениям и темам Sloppy\n' +
          '• 📋 /my — статус твоих тем и тикетов\n' +
          '• ✖️ /cancel — отменить текущее действие\n' +
          '• 🆔 /whoami — показать твой Telegram ID',
        replyMarkup: buildMainMenuKeyboard(config),
      });
      return;
    }

    if (text === '/claim_admin') {
      if (isAdmin(userId)) {
        await tg.sendMessage({
          chatId,
          text: '👑 Ты уже распознана как администратор бота модерации и баг-репортов!',
        });
        return;
      }
      if (getAllAdminIds().length === 0) {
        runtimeAdminIds = [userId];
        await writeFileAtomic(
          runtimeAdminFile,
          `${JSON.stringify({ adminIds: runtimeAdminIds, claimedAt: new Date().toISOString() }, null, 2)}\n`,
        );
        await tg.sendMessage({
          chatId,
          text: '👑 <b>Администратор привязан!</b> Теперь все заявки тем и карточки <code>#БАГ_РЕПОРТ</code> приходят сюда.',
        });
        return;
      }
      await tg.sendMessage({
        chatId,
        text: '⛔ Администратор бота уже настроен.',
      });
      return;
    }

    if (text === '/whoami') {
      await tg.sendMessage({
        chatId,
        text: `Твой числовой Telegram ID: <code>${escapeHtml(userId)}</code>${isAdmin(userId) ? ' (👑 Администратор модерации)' : ''}`,
      });
      return;
    }

    if (text === '/cancel') {
      drafts.delete(userId);
      bugDrafts.delete(userId);
      adminPrompts.delete(userId);
      await tg.sendMessage({
        chatId,
        text: 'Текущее действие отменено. Главное меню: /start',
      });
      return;
    }

    if (text === '/my') {
      const list = await listUserSubmissions(userId);
      const bugs = await listUserBugTickets(userId);
      if (list.length === 0 && bugs.length === 0) {
        await tg.sendMessage({
          chatId,
          text: 'У тебя пока нет отправленных тем или баг-репортов.\n• Предложить тему: /submit\n• Сообщить о баге: /bug',
        });
        return;
      }
      const sections = [];
      if (list.length > 0) {
        const statusMap = {
          pending: '⏳ На модерации',
          publishing: '🚀 Публикуется',
          approved: '✅ Опубликована',
          needs_revision: '💬 На доработке',
          rejected: '❌ Отклонена',
        };
        const lines = list.slice(0, 10).map((r) => {
          const st = statusMap[r.status] || r.status;
          return `• <b>${escapeHtml(r.catalogEntry.title)}</b> (<code>#${escapeHtml(r.subId)}</code>) — ${st}`;
        });
        sections.push(`🎨 <b>Твои темы:</b>\n${lines.join('\n')}`);
      }
      if (bugs.length > 0) {
        const bugStatusMap = {
          open: '⏳ Отправлен',
          in_progress: '🛠 В работе',
          closed: '🗑 Закрыт',
        };
        const bLines = bugs.slice(0, 10).map((b) => {
          const st = bugStatusMap[b.status] || b.status;
          return `• <b>${escapeHtml(b.projectLabel)}</b> (<code>#${escapeHtml(b.bugId)}</code>) — ${st}`;
        });
        sections.push(`🐞 <b>Твои баг-репорты:</b>\n${bLines.join('\n')}`);
      }
      await tg.sendMessage({
        chatId,
        text: sections.join('\n\n'),
      });
      return;
    }

    if (text === '/submit') {
      await startSubmitFlow(chatId, msg.from);
      return;
    }

    if (text === '/bug') {
      await startBugReportFlow(chatId, msg.from);
      return;
    }

    // Если пользователь сейчас заполняет баг-репорт (или ответ по тикету), обрабатываем его до перехвата .json тем!
    const bugDraft = bugDrafts.get(userId);
    if (bugDraft) {
      await handleBugDraftMessage(msg, bugDraft);
      return;
    }

    const draft = drafts.get(userId);

    // Если прислали .json или .zip документ (даже сразу без /submit или внутри шага)
    if (msg.document) {
      const fileName = String(msg.document.file_name || '').toLowerCase();
      if (fileName.endsWith('.json') || fileName.endsWith('.zip')) {
        const pendingCount = await countUserPending(userId);
        if (!isAdmin(userId) && pendingCount >= config.limits.maxPendingPerUser) {
          await tg.sendMessage({
            chatId,
            text: `⏳ У тебя уже ${pendingCount} заявок на рассмотрении. Дождись ответа модератора.`,
          });
          return;
        }
        await handleDocumentUploadInAnyMode(msg, draft);
        return;
      }
    }

    if (!draft) {
      await tg.sendMessage({
        chatId,
        text:
          'Выбери действие:\n' +
          '• 🎨 Предложить тему в Тематеку — /submit (или сразу пришли <code>theme-pack.json</code> / <code>.zip</code>)\n' +
          '• 🐞 Сообщить о баге в расширении или теме — /bug',
        replyMarkup: buildMainMenuKeyboard(config),
      });
      return;
    }

    // --- Пошаговый диалог креатора ---
    if (draft.step === 'await_title') {
      if (!text) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: 'Напиши текстовое название темы:',
        });
        return;
      }
      const [rawTitle, ...descParts] = text.split('|');
      const nextTitle = rawTitle.trim().slice(0, 100);
      if (!nextTitle) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: 'Название не может быть пустым. Попробуй ещё раз:',
        });
        return;
      }
      draft.title = nextTitle;
      if (descParts.length > 0) {
        draft.description = descParts.join('|').trim().slice(0, 400);
      }
      draft.step = 'await_author';
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: `Отлично, <b>«${escapeHtml(draft.title)}»</b>!`,
      });
      return;
    }

    if (draft.step === 'await_author') {
      const parsedAuthor = parseAuthorInput(text, msg.from);
      if (!parsedAuthor) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: 'Отправь своё отображаемое имя или @ник текстом:',
        });
        return;
      }
      draft.authorName = parsedAuthor.authorName;
      draft.authorHandle = parsedAuthor.authorHandle;
      draft.authorEntered = true;
      draft.step = 'await_author_channel';
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: `👤 Автор: <b>${escapeHtml(formatDraftAuthorDisplay(draft))}</b>`,
      });
      return;
    }

    if (draft.step === 'await_author_channel') {
      if (!text) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice:
            'Отправь текстовую ссылку (например <code>https://t.me/...</code> или <code>@канал</code>) либо нажми «⏭ Пропустить (нет канала)»:',
        });
        return;
      }
      const norm = normalizeAuthorChannel(text);
      if (!norm.ok || !norm.url) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: `⛔ ${escapeHtml(norm.error || 'Некорректная ссылка на канал. Укажи @канал или https://t.me/канал')}`,
        });
        return;
      }
      draft.authorUrl = norm.url;
      draft.authorChannelTitle = norm.channelTitle;
      draft.channelSkipped = false;
      draft.step = 'await_styles';
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: `✅ Ссылка на ТГК сохранена: <code>${escapeHtml(norm.url)}</code>`,
      });
      return;
    }

    if (draft.step === 'await_custom_category') {
      const cleanCat = sanitizeSuggestedCategory(text);
      if (!cleanCat || cleanCat.length < 2) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: '⛔ Название категории должно содержать хотя бы 2 символа (до 40 символов):',
        });
        return;
      }
      draft.suggestedCategory = cleanCat;
      draft.step = 'await_styles';
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: `💡 Предложена новая категория: <b>«${escapeHtml(cleanCat)}»</b>`,
      });
      return;
    }

    if (draft.step === 'await_styles' || draft.step === 'await_colors' || draft.step === 'await_flags') {
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: 'Выбери нужные пункты кнопками ниже или нажми «⬅ Назад» 👇',
      });
      return;
    }

    if (draft.step === 'await_preview_desktop' || draft.step === 'await_preview_desktop_after_pack') {
      const buf = await extractImageFromMessage(msg, config.limits.maxPreviewBytes);
      if (!buf) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: 'Пришли скриншот превью для ПК (<code>16:9</code>) как фото или файл PNG/JPG/WebP:',
        });
        return;
      }
      const imgCheck = normalizeAndValidateSubmission(
        {
          meta: { title: draft.title || 'check' },
          stTheme: draft.stTheme || { name: 'check', custom_css: '' },
          previewDesktopBuf: buf,
        },
        config.limits,
      );
      const imgErr = imgCheck.errors.find((e) => e.startsWith('Превью ПК:'));
      if (imgErr) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: `⛔ ${escapeHtml(imgErr)}`,
        });
        return;
      }

      draft.previewDesktopBuf = buf;
      const afterPack = draft.step === 'await_preview_desktop_after_pack';
      draft.step = afterPack ? 'await_preview_mobile_after_pack' : 'await_preview_mobile';

      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: '✅ Превью ПК принято!',
      });
      return;
    }

    if (draft.step === 'await_preview_mobile' || draft.step === 'await_preview_mobile_after_pack') {
      const buf = await extractImageFromMessage(msg, config.limits.maxPreviewBytes);
      if (!buf) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: 'Пришли мобильное превью как картинку или нажми кнопку «⏭ Пропустить мобильное превью»:',
        });
        return;
      }
      const imgCheck = normalizeAndValidateSubmission(
        {
          meta: { title: draft.title || 'check' },
          stTheme: draft.stTheme || { name: 'check', custom_css: '' },
          previewMobileBuf: buf,
        },
        config.limits,
      );
      const imgErr = imgCheck.errors.find((e) => e.startsWith('Превью телефона:'));
      if (imgErr) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: `⛔ ${escapeHtml(imgErr)}`,
        });
        return;
      }

      draft.previewMobileBuf = buf;
      draft.previewMobileSkipped = false;
      if (draft.step === 'await_preview_mobile_after_pack') {
        await finalizeWizardDraft(chatId, msg.from, draft);
        return;
      }
      if (draft.entryMode === 'bare_json' && draft.stTheme) {
        draft.step = 'await_wallpaper_desktop';
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: '✅ Мобильное превью принято!',
        });
        return;
      }

      draft.step = 'await_theme_json';
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: '✅ Мобильное превью принято!',
      });
      return;
    }

    if (draft.step === 'await_theme_json') {
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: 'Прикрепи файл темы с расширением <code>.json</code> как документ Telegram:',
      });
      return;
    }

    if (draft.step === 'await_wallpaper_desktop') {
      const buf = await extractImageFromMessage(msg, config.limits.maxWallpaperBytes);
      if (!buf) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice:
            'Пришли картинку обоев ПК (PNG/JPG/WebP) или нажми «🚀 Без обоев — отправить на модерацию»:',
        });
        return;
      }
      const imgCheck = normalizeAndValidateSubmission(
        {
          meta: { title: draft.title || 'check' },
          stTheme: draft.stTheme || { name: 'check', custom_css: '' },
          wallpaperDesktopBuf: buf,
        },
        config.limits,
      );
      const imgErr = imgCheck.errors.find((e) => e.startsWith('Обои ПК:'));
      if (imgErr) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: `⛔ ${escapeHtml(imgErr)}`,
        });
        return;
      }
      draft.wallpaperDesktopBuf = buf;
      draft.wallpaperDesktopSkipped = false;
      draft.step = 'await_wallpaper_mobile';
      await renderWizardStep(chatId, msg.from, draft, {
        prefixNotice: '✅ Обои ПК прикреплены!',
      });
      return;
    }

    if (draft.step === 'await_wallpaper_mobile') {
      const buf = await extractImageFromMessage(msg, config.limits.maxWallpaperBytes);
      if (!buf) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: 'Пришли картинку мобильных обоев или нажми кнопку «🚀 Отправить тему на модерацию»:',
        });
        return;
      }
      const imgCheck = normalizeAndValidateSubmission(
        {
          meta: { title: draft.title || 'check' },
          stTheme: draft.stTheme || { name: 'check', custom_css: '' },
          wallpaperMobileBuf: buf,
        },
        config.limits,
      );
      const imgErr = imgCheck.errors.find((e) => e.startsWith('Обои телефона:'));
      if (imgErr) {
        await renderWizardStep(chatId, msg.from, draft, {
          prefixNotice: `⛔ ${escapeHtml(imgErr)}`,
        });
        return;
      }
      draft.wallpaperMobileBuf = buf;
      await finalizeWizardDraft(chatId, msg.from, draft);
    }
  }

  async function handleCallbackQuery(cb) {
    const data = String(cb.data || '');
    const fromUser = cb.from;
    const userId = String(fromUser.id);
    const chatId = cb.message?.chat?.id;
    const messageId = cb.message?.message_id;

    // --- 0. Кнопки главного меню (/start) и потока баг-репортов (/bug) ---
    if (data === 'menu:submit') {
      await tg.answerCallbackQuery({ callbackQueryId: cb.id });
      if (chatId) await startSubmitFlow(chatId, fromUser);
      return;
    }

    if (data === 'menu:bug') {
      await tg.answerCallbackQuery({ callbackQueryId: cb.id });
      if (chatId) await startBugReportFlow(chatId, fromUser);
      return;
    }

    if (data.startsWith('bug:')) {
      if (data.startsWith('bug:followup:')) {
        const bugId = data.slice('bug:followup:'.length);
        const ticket = await loadBugTicketFromDisk(bugId);
        if (!ticket || String(ticket.reporter?.id) !== userId || ticket.status === 'closed') {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Тикет не найден или уже закрыт',
            showAlert: true,
          });
          return;
        }
        drafts.delete(userId);
        bugDrafts.set(userId, {
          step: 'await_followup',
          projectKey: ticket.projectKey,
          projectLabel: ticket.projectLabel,
          texts: [],
          attachments: [],
          followupBugId: bugId,
        });
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await tg.sendMessage({
          chatId,
          text: `💬 Напиши одним сообщением свой ответ или уточнение к тикету <code>#${escapeHtml(bugId)}</code> (/cancel для отмены):`,
          replyMarkup: {
            inline_keyboard: [[{ text: '⬅ Назад', callback_data: 'bug:back' }]],
          },
        });
        return;
      }

      const bDraft = bugDrafts.get(userId);
      if (!bDraft) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: 'Черновик баг-репорта устарел. Начни заново: /bug',
          showAlert: true,
        });
        return;
      }

      if (data === 'bug:cancel') {
        bugDrafts.delete(userId);
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Отменено' });
        if (chatId && messageId) {
          await tg.editMessageText({
            chatId,
            messageId,
            text: 'Отправка баг-репорта отменена. Главное меню: /start',
          });
        }
        return;
      }

      if (data === 'bug:back' || data === 'bug:back_proj') {
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        if (bDraft.step === 'collect_details') {
          bDraft.step = 'choose_project';
          await renderBugStep(chatId, bDraft, { editMessageId: messageId });
          return;
        }
        bugDrafts.delete(userId);
        await sendOrEditStepMessage(
          chatId,
          'Выбери нужное действие:\n• 🎨 Предложить тему в Тематеку — /submit\n• 🐞 Баг-репорт — /bug',
          buildMainMenuKeyboard(config),
          messageId,
        );
        return;
      }

      if (data === 'bug:next_collect') {
        if (!bDraft.projectKey) {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Сначала выбери проект!',
            showAlert: true,
          });
          return;
        }
        bDraft.step = 'collect_details';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderBugStep(chatId, bDraft, { editMessageId: messageId });
        return;
      }

      if (data === 'bug:clear_content') {
        bDraft.texts = [];
        bDraft.attachments = [];
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Черновик описания очищен' });
        await renderBugStep(chatId, bDraft, { editMessageId: messageId });
        return;
      }

      if (data.startsWith('bug:proj:')) {
        const key = data.slice('bug:proj:'.length);
        const found = BUG_PROJECTS.find(([k]) => k === key);
        if (!found) {
          await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Неизвестный проект' });
          return;
        }
        bDraft.projectKey = found[0];
        bDraft.projectLabel = found[1];
        bDraft.step = 'collect_details';

        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderBugStep(chatId, bDraft, { editMessageId: messageId });
        return;
      }

      if (data === 'bug:send') {
        const sent = await finalizeBugDraft(chatId, fromUser, bDraft);
        if (!sent) {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Сначала напиши описание бага или прикрепи скриншот/лог!',
            showAlert: true,
          });
          return;
        }
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Отчёт отправлен!' });
        return;
      }
    }

    // --- 0b. Кнопки Слоппи для управления карточками #БАГ_РЕПОРТ ---
    if (data.startsWith('bugmod:')) {
      if (!isAdmin(userId)) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: '⛔ Доступно только администратору',
          showAlert: true,
        });
        return;
      }

      const [, action, bugId] = data.split(':');
      const ticket = await loadBugTicketFromDisk(bugId);
      if (!ticket) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: 'Тикет не найден на диске',
          showAlert: true,
        });
        return;
      }

      if (action === 'take') {
        if (ticket.status === 'closed') {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Тикет уже закрыт',
            showAlert: true,
          });
          return;
        }
        const updated = await updateBugTicketRecord(bugId, { status: 'in_progress' });
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: 'Взято в работу, автор уведомлён!',
        });

        await tg
          .sendMessage({
            chatId: ticket.reporter.chatId,
            text:
              `🛠 <b>Твой баг-репорт <code>#${escapeHtml(bugId)}</code> взят в работу!</b>\n\n` +
              `🧩 Проект: <b>${escapeHtml(ticket.projectLabel)}</b>\n` +
              'Sloppy уже изучает отчёт. Если понадобятся детали или появится решение, я пришлю ответ сюда.',
          })
          .catch(() => {});

        if (chatId && messageId && updated) {
          await tg
            .editMessageText({
              chatId,
              messageId,
              text: `${formatBugReportCardHtml(updated)}\n\n🛠 <b>СТАТУС: Взято в работу</b> (автор уведомлён)`,
              replyMarkup: buildBugAdminKeyboard(bugId, 'in_progress'),
            })
            .catch(() => {});
        }
        return;
      }

      if (action === 'reply') {
        if (ticket.status === 'closed') {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Тикет уже закрыт',
            showAlert: true,
          });
          return;
        }
        adminPrompts.set(userId, {
          action: 'bug_reply',
          bugId,
          cardChatId: chatId,
          cardMessageId: messageId,
        });
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await tg.sendMessage({
          chatId,
          text:
            `💬 Напиши одним сообщением ответ для автора баг-репорта <code>#${escapeHtml(bugId)}</code> ` +
            `(${escapeHtml(ticket.projectLabel)}) — бот доставит его от лица помощника без раскрытия твоей лички (или /cancel для отмены):`,
        });
        return;
      }

      if (action === 'close') {
        const curPrompt = adminPrompts.get(userId);
        if (curPrompt?.bugId === bugId) {
          adminPrompts.delete(userId);
        }
        const updated = await updateBugTicketRecord(bugId, { status: 'closed' });
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Тикет закрыт' });
        if (chatId && messageId && updated) {
          await tg
            .editMessageText({
              chatId,
              messageId,
              text: `${formatBugReportCardHtml(updated)}\n\n🗑 <b>СТАТУС: Тикет закрыт</b>`,
              replyMarkup: buildBugAdminKeyboard(bugId, 'closed'),
            })
            .catch(() => {});
        }
        return;
      }
    }

    // --- 1. Кнопки мастера подачи (/submit) ---
    if (data.startsWith('wiz:')) {
      const draft = drafts.get(userId);
      if (!draft) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: 'Черновик устарел. Начни заново: /submit',
          showAlert: true,
        });
        return;
      }

      if (data === 'wiz:cancel') {
        drafts.delete(userId);
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Отменено' });
        if (chatId && messageId) {
          await tg.editMessageText({
            chatId,
            messageId,
            text: 'Подача темы отменена. Начать снова: /submit',
          });
        }
        return;
      }

      if (data === 'wiz:back') {
        const prevStep = getPreviousWizardStep(draft.step);
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        if (!prevStep) {
          drafts.delete(userId);
          await sendOrEditStepMessage(
            chatId,
            'Выбери нужное действие:\n• 🎨 Предложить тему в Тематеку — /submit\n• 🐞 Баг-репорт — /bug',
            buildMainMenuKeyboard(config),
            messageId,
          );
          return;
        }
        draft.step = prevStep;
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:next') {
        const nextStep = getNextWizardStep(draft);
        if (!nextStep) {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Сначала заполни текущий шаг!',
            showAlert: true,
          });
          return;
        }
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        if (nextStep === 'FINALIZE') {
          await finalizeWizardDraft(chatId, fromUser, draft);
          return;
        }
        draft.step = nextStep;
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:start_steps') {
        draft.step = 'await_title';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:use_tg_handle') {
        draft.authorHandle = fromUser.username ? `@${fromUser.username}` : `@user_${userId}`;
        draft.authorName = fromUser.first_name || draft.authorHandle.replace(/^@/, '');
        draft.authorEntered = true;
        draft.step = 'await_author_channel';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, {
          editMessageId: messageId,
          prefixNotice: `👤 Автор: <b>${escapeHtml(formatDraftAuthorDisplay(draft))}</b>`,
        });
        return;
      }

      if (data === 'wiz:skip_channel') {
        draft.authorUrl = '';
        draft.authorChannelTitle = '';
        draft.channelSkipped = true;
        draft.step = 'await_styles';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Канал пропущен' });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:suggest_cat') {
        draft.step = 'await_custom_category';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:clear_suggest_cat') {
        draft.suggestedCategory = '';
        draft.step = 'await_styles';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Предложенная категория убрана' });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data.startsWith('wiz:style:')) {
        const key = data.slice('wiz:style:'.length);
        if (draft.styles.includes(key)) {
          draft.styles = draft.styles.filter((s) => s !== key);
        } else {
          draft.styles.push(key);
        }
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:styles_done') {
        if (draft.styles.length === 0) draft.styles = ['art'];
        draft.step = 'await_colors';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data.startsWith('wiz:color:')) {
        const key = data.slice('wiz:color:'.length);
        if (draft.colors.includes(key)) {
          draft.colors = draft.colors.filter((c) => c !== key);
        } else {
          draft.colors.push(key);
        }
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:colors_done') {
        if (draft.colors.length === 0) draft.colors = ['dark'];
        draft.step = 'await_flags';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:toggle_anim') {
        draft.animated = !draft.animated;
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:toggle_min') {
        if (draft.styles.includes('minimalism')) {
          draft.styles = draft.styles.filter((s) => s !== 'minimalism');
          if (draft.styles.length === 0) draft.styles = ['art'];
        } else {
          draft.styles.push('minimalism');
        }
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:flags_done') {
        draft.step =
          draft.entryMode === 'pack_missing_preview'
            ? 'await_preview_desktop_after_pack'
            : 'await_preview_desktop';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft);
        return;
      }

      if (data === 'wiz:skip_mobile_preview') {
        draft.previewMobileBuf = null;
        draft.previewMobileSkipped = true;
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Мобильное превью пропущено' });
        if (draft.step === 'await_preview_mobile_after_pack') {
          await finalizeWizardDraft(chatId, fromUser, draft);
          return;
        }
        if (draft.entryMode === 'bare_json' && draft.stTheme) {
          draft.step = 'await_wallpaper_desktop';
          await renderWizardStep(chatId, fromUser, draft);
          return;
        }
        draft.step = 'await_theme_json';
        await renderWizardStep(chatId, fromUser, draft);
        return;
      }

      if (data === 'wiz:skip_wp_desktop') {
        draft.wallpaperDesktopBuf = null;
        draft.wallpaperDesktopSkipped = true;
        draft.step = 'await_wallpaper_mobile';
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:clear_wp_desktop') {
        draft.wallpaperDesktopBuf = null;
        draft.wallpaperDesktopSkipped = true;
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Обои ПК убраны' });
        await renderWizardStep(chatId, fromUser, draft, { editMessageId: messageId });
        return;
      }

      if (data === 'wiz:finish_now') {
        if (!draft.previewDesktopBuf) {
          draft.step = 'await_preview_desktop';
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Нужен скриншот превью ПК',
            showAlert: true,
          });
          await renderWizardStep(chatId, fromUser, draft);
          return;
        }
        if (!draft.stTheme) {
          draft.step = 'await_theme_json';
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Нужен JSON-файл темы',
            showAlert: true,
          });
          await renderWizardStep(chatId, fromUser, draft);
          return;
        }
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Отправляю на проверку...' });
        await finalizeWizardDraft(chatId, fromUser, draft);
        return;
      }
    }

    // --- 2. Кнопка переотправки после комментария «На доработку» ---
    if (data.startsWith('rev:resume:')) {
      const subId = data.slice('rev:resume:'.length);
      const loaded = await loadSubmissionFromDisk(subId);
      if (!loaded || String(loaded.record.submitter.id) !== userId) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: 'Заявка не найдена',
          showAlert: true,
        });
        return;
      }
      const draft = createEmptyDraft(
        fromUser,
        loaded.record.catalogEntry,
        loaded.record.suggestedCategory || '',
      );
      draft.entryMode = 'revision';
      if (loaded.assets.themeJson?.buffer) {
        try {
          draft.stTheme = JSON.parse(loaded.assets.themeJson.buffer.toString('utf8'));
          draft.stThemeRawBytes = loaded.assets.themeJson.buffer.length;
        } catch {
          draft.stTheme = null;
        }
      }
      draft.previewDesktopBuf = loaded.assets.previewDesktop?.buffer || null;
      draft.previewMobileBuf = loaded.assets.previewMobile?.buffer || null;
      draft.wallpaperDesktopBuf = loaded.assets.wallpaperDesktop?.buffer || null;
      draft.wallpaperMobileBuf = loaded.assets.wallpaperMobile?.buffer || null;
      draft.step = 'await_theme_json';
      drafts.set(userId, draft);

      await tg.answerCallbackQuery({ callbackQueryId: cb.id });
      await renderWizardStep(chatId, fromUser, draft, {
        prefixNotice:
          `🔄 Обновление темы <b>«${escapeHtml(draft.title)}»</b> (все ответы, категории и превью сохранены — можно прислать новый <code>.json</code> или нажать «⬅ Назад», чтобы поправить любой шаг!).`,
      });
      return;
    }

    // --- 3. Кнопки карточки модерации админа (Слоппи — ADMIN_TELEGRAM_ID) ---
    if (data.startsWith('mod:')) {
      if (!isAdmin(userId)) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: '⛔ Доступно только администратору витрины',
          showAlert: true,
        });
        return;
      }

      const [, action, subId] = data.split(':');
      const loaded = await loadSubmissionFromDisk(subId);
      if (!loaded) {
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: 'Заявка не найдена на диске',
          showAlert: true,
        });
        return;
      }

      const { record, assets } = loaded;

      if (action === 'approve' || action === 'approve_cat' || action === 'approve_nocat') {
        if (record.status === 'approved' || record.status === 'publishing') {
          await tg.answerCallbackQuery({
            callbackQueryId: cb.id,
            text: 'Эта тема уже опубликована!',
            showAlert: true,
          });
          return;
        }

        const shouldAddCategory = action === 'approve_cat' && Boolean(record.suggestedCategory);
        await updateSubmissionRecord(subId, { status: 'publishing' });
        await tg.answerCallbackQuery({
          callbackQueryId: cb.id,
          text: shouldAddCategory
            ? 'Публикую тему и добавляю новую категорию...'
            : 'Публикую тему в витрину...',
        });

        try {
          const pubResult = await pub.publishApprovedTheme({
            catalogEntry: record.catalogEntry,
            assets,
            approvedCategoryLabel: shouldAddCategory ? record.suggestedCategory : '',
          });

          const updatedRecord =
            (await updateSubmissionRecord(subId, {
              status: 'approved',
              catalogEntry: pubResult.publishedEntry || record.catalogEntry,
              categoryApproved: shouldAddCategory,
              publishedResult: pubResult,
            })) || record;

          const ghLine = pubResult.githubCommit
            ? `\n🐙 <b>GitHub зеркало:</b> коммит <code>${escapeHtml(pubResult.githubCommit.commitSha.slice(0, 7))}</code>`
            : '';

          let catStatusLine = '';
          if (pubResult.addedCategory) {
            catStatusLine = `\n🏷 <b>Добавлена категория:</b> «${escapeHtml(pubResult.addedCategory.label)}» (<code>${escapeHtml(pubResult.addedCategory.id)}</code>)`;
          } else if (record.suggestedCategory && !shouldAddCategory) {
            catStatusLine = `\n🏷 <i>Опубликовано без добавления категории «${escapeHtml(record.suggestedCategory)}»</i>`;
          }

          if (chatId && messageId) {
            const availableCats = await getAvailableCategories();
            await tg.editMessageText({
              chatId,
              messageId,
              text:
                `${formatModerationCardHtml(updatedRecord, availableCats)}\n\n` +
                `✅ <b>ОПУБЛИКОВАНО В ВИТРИНЕ!</b>\n` +
                `📦 Версия каталога: <code>${escapeHtml(pubResult.catalogVersion)}</code>` +
                `${catStatusLine}` +
                `${ghLine}\n` +
                `🌐 Ссылка: ${escapeHtml(pubResult.themeUrl)}`,
            });
          }

          const creatorCatNotice = pubResult.addedCategory
            ? `\n🏷 Твоя предложенная категория <b>«${escapeHtml(pubResult.addedCategory.label)}»</b> тоже одобрена и добавлена в фильтры Тематеки!\n`
            : '';

          await tg
            .sendMessage({
              chatId: record.submitter.chatId,
              text:
                `🎉 <b>Твоя тема «${escapeHtml(record.catalogEntry.title)}» опубликована в витрине «Тематека · Themateka»!</b>\n` +
                `${creatorCatNotice}\n` +
                `Теперь она доступна и на веб-сайте, и прямо внутри расширения SillyTavern у всех пользователей:\n` +
                `${escapeHtml(pubResult.themeUrl)}`,
            })
            .catch(() => {});
        } catch (err) {
          await updateSubmissionRecord(subId, { status: 'pending' });
          await tg.sendMessage({
            chatId,
            text: `❌ Ошибка публикации заявки <code>#${escapeHtml(subId)}</code>: ${escapeHtml(err.message)}`,
          });
        }
        return;
      }

      if (action === 'revise') {
        adminPrompts.set(userId, {
          action: 'revise',
          subId,
          cardChatId: chatId,
          cardMessageId: messageId,
        });
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await tg.sendMessage({
          chatId,
          text:
            `💬 Напиши одним сообщением комментарий на доработку для автора темы <b>«${escapeHtml(record.catalogEntry.title)}»</b> ` +
            '(или отправь /cancel для отмены):',
        });
        return;
      }

      if (action === 'reject') {
        adminPrompts.set(userId, {
          action: 'reject',
          subId,
          cardChatId: chatId,
          cardMessageId: messageId,
        });
        await tg.answerCallbackQuery({ callbackQueryId: cb.id });
        await tg.sendMessage({
          chatId,
          text:
            `❌ Напиши короткую причину отклонения для автора темы <b>«${escapeHtml(record.catalogEntry.title)}»</b> ` +
            'или нажми кнопку отклонения без комментария:',
          replyMarkup: {
            inline_keyboard: [
              [
                {
                  text: '❌ Отклонить без комментария',
                  callback_data: `mod:reject_silent:${subId}`,
                },
              ],
            ],
          },
        });
        return;
      }

      if (action === 'reject_silent') {
        adminPrompts.delete(userId);
        await updateSubmissionRecord(subId, {
          status: 'rejected',
          moderatorNote: 'Без комментария',
        });
        await tg.answerCallbackQuery({ callbackQueryId: cb.id, text: 'Отклонено' });

        await tg
          .sendMessage({
            chatId: record.submitter.chatId,
            text: `❌ К сожалению, заявка <b>«${escapeHtml(record.catalogEntry.title)}»</b> (<code>#${escapeHtml(subId)}</code>) не прошла модерацию.`,
          })
          .catch(() => {});

        if (chatId && messageId) {
          const availableCats = await getAvailableCategories();
          await tg
            .editMessageText({
              chatId,
              messageId,
              text: `${formatModerationCardHtml(record, availableCats)}\n\n❌ <b>СТАТУС: Отклонено</b>`,
            })
            .catch(() => {});
        }
      }
    }
  }

  /**
   * Обработка одного объекта Update от Telegram (подходит и для Long Polling, и для Webhook).
   */
  async function processUpdate(update) {
    if (!update || typeof update !== 'object') return;
    if (typeof update.update_id === 'number' && update.update_id >= lastUpdateId) {
      lastUpdateId = update.update_id + 1;
    }
    if (update.message) {
      await handleMessage(update.message);
    } else if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
    }
  }

  /**
   * Запускает цикл Long Polling (если TELEGRAM_MODE=polling).
   */
  async function startPolling() {
    if (!config.telegram.token) {
      console.log(
        `[ThemeGallery] Waiting for TELEGRAM_BOT_TOKEN in ${config.envPath || '.env'}`,
      );
      return;
    }

    pollingAbort = new AbortController();
    let botIdentified = false;
    try {
      const me = await tg.getMe();
      botIdentified = true;
      console.log(`[ThemeGallery Bot] Авторизован как @${me.username} (режим: polling)`);
    } catch (err) {
      console.error(
        `[ThemeGallery Bot] Не удалось выполнить getMe при старте (проверьте TELEGRAM_BOT_TOKEN или сеть), повтор в фоне: ${err.message}`,
      );
    }

    (async () => {
      while (!pollingAbort.signal.aborted) {
        try {
          if (!botIdentified) {
            const me = await tg.getMe();
            botIdentified = true;
            console.log(`[ThemeGallery Bot] Авторизован как @${me.username} (режим: polling)`);
          }
          const updates = await tg.getUpdates({
            offset: lastUpdateId,
            timeout: 25,
            signal: pollingAbort.signal,
          });
          for (const u of updates) {
            await processUpdate(u);
          }
        } catch (err) {
          if (pollingAbort.signal.aborted) break;
          console.error('[bot] Ошибка long-polling (повтор через 5 сек):', err.message);
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    })();
  }

  function stopPolling() {
    if (pollingAbort) {
      pollingAbort.abort();
      pollingAbort = null;
    }
  }

  return {
    processUpdate,
    startPolling,
    stopPolling,
    loadSubmissionFromDisk,
    listUserSubmissions,
    loadBugTicketFromDisk,
    listUserBugTickets,
  };
}

// Прямой запуск только бота: `node bot.mjs`
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const config = loadConfig();
  const bot = createModerationBot(config);
  bot.startPolling().catch((err) => {
    console.error('[bot] Критическая ошибка старта:', err);
    process.exitCode = 1;
  });
}
