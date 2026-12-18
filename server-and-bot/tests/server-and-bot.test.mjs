import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createModerationBot } from '../bot.mjs';
import { loadConfig, parseGitHubRepoSpec } from '../config.mjs';
import { startService } from '../index.mjs';
import { parseThemePackBuffer, parseThemeZipBuffer } from '../pack-normalizer.mjs';
import { createPublisher } from '../publisher.mjs';
import {
  DEFAULT_STYLE_CATEGORIES,
  auditCustomCss,
  auditStThemeObject,
  detectBom,
  escapeHtml,
  normalizeAuthorChannel,
  parseSafeJsonBuffer,
  sanitizeHttpsUrl,
  slugifyCategoryId,
  validateImageBuffer,
} from '../security.mjs';
import { createGalleryServer } from '../server.mjs';
import { buildSimpleZip, extractSafeZip } from '../zip-reader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(backendRoot, '..');

// Минимальный валидный 1x1 PNG в Base64
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_BUF = Buffer.from(TINY_PNG_BASE64, 'base64');
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

function walkFiles(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.env') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'data' || ent.name === 'site') continue;
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

test('Все файлы server-and-bot/ и ARCHITECTURE_RU.md записаны в UTF-8 без BOM и без утечек секретов', () => {
  const archFile = path.join(repoRoot, 'ARCHITECTURE_RU.md');
  const files = [...walkFiles(backendRoot), ...(fs.existsSync(archFile) ? [archFile] : [])];
  assert.ok(files.length >= 12);

  for (const file of files) {
    const buf = fs.readFileSync(file);
    assert.equal(detectBom(buf), null, `Обнаружен BOM в файле ${file}`);
  }

  const envExample = fs.readFileSync(path.join(backendRoot, '.env.example'), 'utf8');
  assert.match(envExample, /TELEGRAM_BOT_TOKEN=<REDACTED>/);
  assert.match(envExample, /ADMIN_TELEGRAM_ID=<REDACTED>/);
  assert.match(envExample, /GITHUB_TOKEN=<REDACTED>/);
});

test('security.mjs: экранирование XSS, блокировка BOM, Prototype Pollution, @import, внешних URL и скрытого SVG JS', () => {
  assert.equal(
    escapeHtml(`<img src=x onerror="alert('PWN')">&`),
    '&lt;img src=x onerror=&quot;alert(&#39;PWN&#39;)&quot;&gt;&amp;',
  );

  // 1. UTF-8 BOM блокируется
  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"name":"A"}')]);
  const bomParsed = parseSafeJsonBuffer(withBom);
  assert.equal(bomParsed.ok, false);
  assert.match(bomParsed.errors[0], /BOM/);

  // 2. Prototype Pollution блокируется
  const protoBuf = Buffer.from('{"name":"A","__proto__":{"polluted":true}}', 'utf8');
  const protoParsed = parseSafeJsonBuffer(protoBuf);
  assert.equal(protoParsed.ok, false);
  assert.match(protoParsed.errors[0], /Prototype Pollution/);

  // 3. Обфусцированный CSS hex-эскейп u/**/r\6c(https://...) и \40import блокируются
  const sneakyImport = auditCustomCss(`\\40 import "https://fonts.googleapis.com/css2?family=Inter";`);
  assert.equal(sneakyImport.ok, false);
  assert.match(sneakyImport.errors.join(' '), /@import/);

  const sneakyUrl = auditCustomCss(`.chat { background: u/**/r\\6c('https://evil.tracker/ip.png'); }`);
  assert.equal(sneakyUrl.ok, false);
  assert.match(sneakyUrl.errors.join(' '), /Внешний сетевой ресурс запрещён/);

  // 4. Встроенный SVG с <script> или onload в base64 блокируется
  const maliciousSvgB64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>',
  ).toString('base64');
  const svgAudit = auditCustomCss(
    `.box { background-image: url("data:image/svg+xml;base64,${maliciousSvgB64}"); }`,
  );
  assert.equal(svgAudit.ok, false);
  assert.match(svgAudit.errors.join(' '), /JS-обработчик|<script>/);

  // 5. Попытка перекрыть интерфейс самой витрины (.sttg-*) блокируется
  const gallerySpoof = auditCustomCss(`.sttg-modal { display: none !important; }`);
  assert.equal(gallerySpoof.ok, false);
  assert.match(gallerySpoof.errors[0], /\.sttg-/);

  // 6. Несбалансированные скобки {} и выход </style> блокируются
  assert.equal(auditCustomCss(`.mes { color: #fff; `).ok, false);
  assert.equal(auditCustomCss(`body {} </style><script>alert(1)</script>`).ok, false);

  // 7. Инъекция в цветовое поле темы ST блокируется
  const colorInject = auditStThemeObject({
    name: 'Evil Color',
    main_text_color: 'red; background: url(https://evil.example/leak)',
    custom_css: 'body { color: #fff; }',
  });
  assert.equal(colorInject.ok, false);

  // 8. HTML/SVG под видом картинки .jpg блокируется по магическим байтам
  const fakeImg = validateImageBuffer(Buffer.from('<svg onload=alert(1)></svg>', 'utf8'));
  assert.equal(fakeImg.ok, false);
  assert.equal(validateImageBuffer(TINY_PNG_BUF).ok, true);

  // 9. Легитимная тема с локальными SVG-фильтрами (#rough-blue, %23r) и data:image/png проходит чисто!
  const cleanSvgB64 = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4" fill="#c84b4b"/></svg>',
  ).toString('base64');
  const cleanTheme = auditStThemeObject({
    name: 'Чистая тема',
    main_text_color: 'rgba(235, 228, 220, 1)',
    custom_css: `
      #chat { filter: url(#rough-blue) url(%23r); background-image: url("${TINY_PNG_DATA_URL}"); }
      .divider { mask-image: url("data:image/svg+xml;base64,${cleanSvgB64}"); }
    `,
  });
  assert.equal(cleanTheme.ok, true, cleanTheme.errors.join('; '));
});

test('zip-reader.mjs и pack-normalizer.mjs: распаковка .zip, защита от Zip Slip и обнуление capabilities у гостей', () => {
  assert.throws(() => {
    buildSimpleZip([{ name: '../../etc/passwd', data: 'nope' }]);
  }, /Zip Slip/);

  const validZip = buildSimpleZip([
    {
      name: 'meta.json',
      data: JSON.stringify({
        title: 'Ведьмин лес',
        author: { name: 'Guest', handle: '@forest_art' },
        styles: ['fantasy', 'minimalism'],
        colors: ['green', 'dark'],
        features: { animated: false, minimalism: true },
        // Даже если гость подложит capabilities вручную — сервер их обнулит!
        capabilities: { collapsibleTopBar: { enabled: true, label: 'HACK' }, loadingSplash: true },
      }),
    },
    {
      name: 'theme.json',
      data: JSON.stringify({
        name: 'Ведьмин лес',
        chat_tint_color: '#122018',
        main_text_color: '#dce8df',
        custom_css: '#chat { background-color: rgba(18, 32, 24, 0.92); }',
      }),
    },
    { name: 'preview-desktop.png', data: TINY_PNG_BUF },
    { name: 'preview-mobile.png', data: TINY_PNG_BUF },
  ]);

  const extracted = extractSafeZip(validZip);
  assert.equal(extracted.size, 4);

  const parsed = parseThemeZipBuffer(validZip);
  assert.equal(parsed.ok, true, parsed.errors.join('; '));
  assert.equal(parsed.catalogEntry.slug, 'vedmin-les');
  assert.equal(parsed.catalogEntry.author.handle, '@forest_art');
  assert.equal(parsed.catalogEntry.features.minimalism, true);
  assert.equal(parsed.catalogEntry.features.hasMobile, true);
  assert.equal(parsed.catalogEntry.capabilities.collapsibleTopBar, false);
  assert.equal(parsed.catalogEntry.capabilities.loadingSplash, false);
});

test('server.mjs: CORS (*), ETag + 304 Not Modified, Cache-Control и защита от обхода путей', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-srv-'));
  const siteDir = path.join(tmpRoot, 'site');
  await fsp.mkdir(path.join(siteDir, 'themes', 'demo'), { recursive: true });
  await fsp.writeFile(path.join(siteDir, 'index.html'), '<!doctype html><h1>Showcase</h1>', 'utf8');
  await fsp.writeFile(
    path.join(siteDir, 'catalog.json'),
    JSON.stringify({ schemaVersion: 1, catalogVersion: '2026.12.17-1', themes: [{ id: 'demo' }] }),
    'utf8',
  );
  await fsp.writeFile(
    path.join(siteDir, 'themes', 'demo', 'theme.json'),
    JSON.stringify({ name: 'Demo', custom_css: '' }),
    'utf8',
  );
  await fsp.writeFile(path.join(tmpRoot, 'secret.txt'), 'TOP_SECRET', 'utf8');

  const config = loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    SITE_DIR: siteDir,
    DATA_DIR: path.join(tmpRoot, 'data'),
    TELEGRAM_ENABLED: 'false',
  });
  config.port = 0;

  const srv = createGalleryServer(config);
  const addr = await srv.listen();
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. OPTIONS preflight
    const optRes = await fetch(`${base}/catalog.json`, { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

    // 2. GET /catalog.json + CORS + ETag
    const catRes = await fetch(`${base}/catalog.json`);
    assert.equal(catRes.status, 200);
    assert.equal(catRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(catRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(catRes.headers.get('x-catalog-version'), '2026.12.17-1');
    assert.match(catRes.headers.get('cache-control') || '', /no-cache/);
    const etag = catRes.headers.get('etag');
    assert.ok(etag);

    // 3. Повторный запрос с If-None-Match -> 304 Not Modified
    const cachedRes = await fetch(`${base}/catalog.json`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(cachedRes.status, 304);

    // 4. Алиас /site/catalog.json тоже работает
    const aliasRes = await fetch(`${base}/site/catalog.json`);
    assert.equal(aliasRes.status, 200);

    // 5. Блокировка скрытых файлов и path traversal
    const dotRes = await fetch(`${base}/.env`);
    assert.equal(dotRes.status, 403);
  } finally {
    await srv.close();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('bot.mjs + publisher.mjs: приём theme-pack.json и пошагового /submit, карточка Слоппи, доработка и публикация в 1 клик (VPS + GitHub зеркало)', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-bot-'));
  const siteDir = path.join(tmpRoot, 'site');
  const dataDir = path.join(tmpRoot, 'data');
  await fsp.mkdir(siteDir, { recursive: true });
  await fsp.writeFile(
    path.join(siteDir, 'catalog.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        catalogVersion: '2026.12.17-1',
        updatedAt: '2026-12-17T10:00:00.000Z',
        authors: [{ id: 'slopi', name: 'Sloppy', handle: '@Sloppy', verified: true }],
        themes: [],
      },
      null,
      2,
    ),
    'utf8',
  );

  const ADMIN_ID = 777000111;
  const CREATOR_ID = 555222333;

  const config = loadConfig({
    HOST: '127.0.0.1',
    PORT: '0',
    PUBLIC_BASE_URL: 'https://themes.slopi.example',
    SITE_DIR: siteDir,
    DATA_DIR: dataDir,
    STORAGE_MODE: 'vps+github',
    TELEGRAM_BOT_TOKEN: '123456:TEST_MOCK_TOKEN',
    ADMIN_TELEGRAM_ID: String(ADMIN_ID),
    GITHUB_TOKEN: 'ghp_mock_token_for_unit_test',
    GITHUB_OWNER: 'sloppyvrush',
    GITHUB_REPO: 'SillyTavern-ThemeGallery',
    GITHUB_BRANCH: 'main',
    GITHUB_SITE_PREFIX: 'site',
  });

  // Мокаем файловое хранилище Telegram и GitHub Git Data API
  const telegramFiles = new Map();
  const sentTelegramCalls = [];
  const githubCommits = [];
  let blobCounter = 0;

  async function mockFetch(urlStr, init = {}) {
    // --- Мок Telegram API ---
    if (urlStr.startsWith('https://api.telegram.org/bot')) {
      const method = urlStr.split('/').pop();
      let payload = null;
      if (typeof init.body === 'string') {
        payload = JSON.parse(init.body);
      } else if (init.body instanceof FormData) {
        payload = {};
        for (const [k, v] of init.body.entries()) {
          payload[k] = typeof v === 'string' ? v : `[Blob:${v.name || 'blob'}:${v.size}]`;
        }
      }
      sentTelegramCalls.push({ method, payload });

      if (method === 'getFile') {
        const fileEntry = telegramFiles.get(payload.file_id);
        return new Response(
          JSON.stringify({
            ok: true,
            result: { file_id: payload.file_id, file_size: fileEntry.length, file_path: payload.file_id },
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          result: method === 'sendMediaGroup' ? [{ message_id: 900 }] : { message_id: sentTelegramCalls.length + 100 },
        }),
        { status: 200 },
      );
    }

    if (urlStr.startsWith('https://api.telegram.org/file/bot')) {
      const fileId = urlStr.split('/').pop();
      const buf = telegramFiles.get(fileId);
      return new Response(buf, { status: 200 });
    }

    // --- Мок GitHub Git Data REST API ---
    if (urlStr.startsWith('https://api.github.com/')) {
      if (urlStr.includes('/git/ref/heads/main') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ object: { sha: 'head_sha_001' } }), { status: 200 });
      }
      if (urlStr.includes('/git/commits/head_sha_001')) {
        return new Response(JSON.stringify({ tree: { sha: 'base_tree_001' } }), { status: 200 });
      }
      if (urlStr.endsWith('/git/blobs')) {
        blobCounter++;
        return new Response(JSON.stringify({ sha: `blob_sha_${blobCounter}` }), { status: 201 });
      }
      if (urlStr.endsWith('/git/trees')) {
        const treeBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ sha: 'new_tree_002', entriesCount: treeBody.tree.length }), {
          status: 201,
        });
      }
      if (urlStr.endsWith('/git/commits') && init.method === 'POST') {
        const commitBody = JSON.parse(init.body);
        githubCommits.push(commitBody);
        return new Response(
          JSON.stringify({
            sha: 'commit_777abcdef',
            html_url: 'https://github.com/sloppyvrush/SillyTavern-ThemeGallery/commit/commit_777abcdef',
          }),
          { status: 201 },
        );
      }
      if (urlStr.includes('/git/refs/heads/main') && init.method === 'PATCH') {
        return new Response(JSON.stringify({ ref: 'refs/heads/main' }), { status: 200 });
      }
    }

    throw new Error(`Unexpected fetch URL in test: ${urlStr}`);
  }

  let cacheInvalidatedCount = 0;
  const publisher = createPublisher(config, {
    fetchImpl: mockFetch,
    onCatalogUpdated: () => {
      cacheInvalidatedCount++;
    },
  });

  const bot = createModerationBot(config, { publisher, fetchImpl: mockFetch });

  try {
    // 1. Креатор отправляет готовый theme-pack.json
    const themePack = {
      packFormat: 'st-theme-gallery-pack/v1',
      meta: {
        title: 'Северное сияние',
        description: 'Холодная северная палитра без анимаций',
        author: { name: 'Aurora', handle: '@aurora_st' },
        styles: ['minimalism', 'art'],
        colors: ['blue', 'dark'],
        features: { animated: false, minimalism: true },
      },
      stTheme: {
        name: 'Северное сияние',
        chat_tint_color: '#0e1726',
        main_text_color: '#e2ecf8',
        custom_css: '#chat { background: rgba(14, 23, 38, 0.9); border-radius: 12px; }',
      },
      previews: {
        desktop: TINY_PNG_DATA_URL,
        mobile: TINY_PNG_DATA_URL,
      },
    };
    const packBuf = Buffer.from(JSON.stringify(themePack), 'utf8');
    assert.equal(parseThemePackBuffer(packBuf).ok, true);
    telegramFiles.set('file_pack_1', packBuf);

    await bot.processUpdate({
      update_id: 1,
      message: {
        message_id: 10,
        from: { id: CREATOR_ID, username: 'aurora_st', first_name: 'Aurora' },
        chat: { id: CREATOR_ID },
        document: { file_id: 'file_pack_1', file_name: 'theme-pack.json' },
      },
    });

    // Проверяем, что Слоппи (ADMIN_ID) получила альбом превьюшек и карточку с кнопкой «Одобрить»
    const mediaGroupCall = sentTelegramCalls.find(
      (c) => c.method === 'sendMediaGroup' && String(c.payload.chat_id) === String(ADMIN_ID),
    );
    assert.ok(mediaGroupCall, 'Админу должен прийти альбом превьюшек sendMediaGroup');

    const adminCardCall = sentTelegramCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(ADMIN_ID) &&
        c.payload.reply_markup?.inline_keyboard,
    );
    assert.ok(adminCardCall, 'Админу должна прийти карточка модерации с inline-кнопками');

    const approveBtn = adminCardCall.payload.reply_markup.inline_keyboard[0][0];
    assert.match(approveBtn.text, /Одобрить/);
    const subId = approveBtn.callback_data.split(':')[2];
    assert.match(subId, /^s_[a-f0-9]+$/);

    // 2. Попытка постороннего пользователя нажать «Одобрить» блокируется!
    await bot.processUpdate({
      update_id: 2,
      callback_query: {
        id: 'cb_intruder',
        from: { id: CREATOR_ID, username: 'aurora_st' },
        data: `mod:approve:${subId}`,
        message: { message_id: 105, chat: { id: CREATOR_ID } },
      },
    });
    const intruderAlert = sentTelegramCalls.find(
      (c) => c.method === 'answerCallbackQuery' && c.payload.callback_query_id === 'cb_intruder',
    );
    assert.match(intruderAlert.payload.text, /только администратору/);

    // 3. Слоппи сначала отправляет комментарий «На доработку»
    await bot.processUpdate({
      update_id: 3,
      callback_query: {
        id: 'cb_revise',
        from: { id: ADMIN_ID, username: 'Sloppy' },
        data: `mod:revise:${subId}`,
        message: { message_id: 105, chat: { id: ADMIN_ID } },
      },
    });
    await bot.processUpdate({
      update_id: 4,
      message: {
        message_id: 12,
        from: { id: ADMIN_ID, username: 'Sloppy' },
        chat: { id: ADMIN_ID },
        text: 'Очень нежно! Осветли чуть-чуть текст цитат, и сразу опубликуем.',
      },
    });

    const revisionToCreator = sentTelegramCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(CREATOR_ID) &&
        c.payload.text.includes('Осветли чуть-чуть текст цитат'),
    );
    assert.ok(revisionToCreator, 'Креатор должен получить текст комментария на доработку');

    // 4. Слоппи нажимает «✅ Одобрить и опубликовать»!
    await bot.processUpdate({
      update_id: 5,
      callback_query: {
        id: 'cb_approve',
        from: { id: ADMIN_ID, username: 'Sloppy' },
        data: `mod:approve:${subId}`,
        message: { message_id: 105, chat: { id: ADMIN_ID } },
      },
    });

    // Проверяем атомарное сохранение на VPS
    const savedCatalog = JSON.parse(await fsp.readFile(path.join(siteDir, 'catalog.json'), 'utf8'));
    assert.equal(savedCatalog.themes.length, 1);
    const pubTheme = savedCatalog.themes[0];
    assert.equal(pubTheme.slug, 'severnoe-siyanie');
    assert.equal(pubTheme.isNew, true);
    assert.ok(pubTheme.publishedAt);
    assert.ok(fs.existsSync(path.join(siteDir, 'themes', 'severnoe-siyanie', 'theme.json')));
    assert.ok(fs.existsSync(path.join(siteDir, 'themes', 'severnoe-siyanie', 'preview-desktop.png')));
    assert.equal(cacheInvalidatedCount, 1);

    // Проверяем, что GitHub зеркало получило единый атомарный коммит
    assert.equal(githubCommits.length, 1);
    assert.match(githubCommits[0].message, /Северное сияние/);

    // Проверяем, что автор получил уведомление «Твоя тема ... опубликована в витрине!»
    const publishedNotice = sentTelegramCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(CREATOR_ID) &&
        c.payload.text.includes('опубликована в витрине'),
    );
    assert.ok(publishedNotice, 'Автор должен получить радостное уведомление о публикации');

    // 5. Проверяем также пошаговый диалог /submit
    telegramFiles.set('step_prev_pc', TINY_PNG_BUF);
    telegramFiles.set(
      'step_bad_json',
      Buffer.from(JSON.stringify({ name: 'Bad', custom_css: 'body { background: url(https://evil.com/x); }' })),
    );
    telegramFiles.set(
      'step_clean_json',
      Buffer.from(JSON.stringify({ name: 'Тихий вечер', custom_css: '#chat { color: #eee; }' })),
    );

    const STEP_USER = 888111222;
    await bot.processUpdate({
      update_id: 10,
      message: {
        message_id: 20,
        from: { id: STEP_USER, username: 'evening_maker', first_name: 'Eve' },
        chat: { id: STEP_USER },
        text: '/submit',
      },
    });
    await bot.processUpdate({
      update_id: 11,
      callback_query: {
        id: 'cb_s1',
        from: { id: STEP_USER, username: 'evening_maker', first_name: 'Eve' },
        data: 'wiz:start_steps',
        message: { message_id: 21, chat: { id: STEP_USER } },
      },
    });
    await bot.processUpdate({
      update_id: 12,
      message: {
        message_id: 22,
        from: { id: STEP_USER, username: 'evening_maker', first_name: 'Eve' },
        chat: { id: STEP_USER },
        text: 'Тихий вечер | Уютная вечерняя тема',
      },
    });
    await bot.processUpdate({
      update_id: 13,
      callback_query: {
        id: 'cb_s2',
        from: { id: STEP_USER, username: 'evening_maker', first_name: 'Eve' },
        data: 'wiz:use_tg_handle',
        message: { message_id: 23, chat: { id: STEP_USER } },
      },
    });
    await bot.processUpdate({
      update_id: 14,
      callback_query: {
        id: 'cb_s3',
        from: { id: STEP_USER, username: 'evening_maker' },
        data: 'wiz:styles_done',
        message: { message_id: 24, chat: { id: STEP_USER } },
      },
    });
    await bot.processUpdate({
      update_id: 15,
      callback_query: {
        id: 'cb_s4',
        from: { id: STEP_USER, username: 'evening_maker' },
        data: 'wiz:colors_done',
        message: { message_id: 24, chat: { id: STEP_USER } },
      },
    });
    await bot.processUpdate({
      update_id: 16,
      callback_query: {
        id: 'cb_s5',
        from: { id: STEP_USER, username: 'evening_maker' },
        data: 'wiz:flags_done',
        message: { message_id: 24, chat: { id: STEP_USER } },
      },
    });
    await bot.processUpdate({
      update_id: 17,
      message: {
        message_id: 25,
        from: { id: STEP_USER, username: 'evening_maker' },
        chat: { id: STEP_USER },
        photo: [{ file_id: 'step_prev_pc', width: 1280, height: 720 }],
      },
    });
    await bot.processUpdate({
      update_id: 18,
      callback_query: {
        id: 'cb_s6',
        from: { id: STEP_USER, username: 'evening_maker' },
        data: 'wiz:skip_mobile_preview',
        message: { message_id: 26, chat: { id: STEP_USER } },
      },
    });
    // Сначала кидаем опасный JSON с внешним URL — бот обязан отклонить его, не сбросив черновик!
    await bot.processUpdate({
      update_id: 19,
      message: {
        message_id: 27,
        from: { id: STEP_USER, username: 'evening_maker' },
        chat: { id: STEP_USER },
        document: { file_id: 'step_bad_json', file_name: 'bad.json' },
      },
    });
    const blockedMsg = sentTelegramCalls.at(-1);
    assert.match(blockedMsg.payload.text, /не прошла проверку безопасности/);

    // Теперь кидаем чистый JSON и завершаем подачу
    await bot.processUpdate({
      update_id: 20,
      message: {
        message_id: 28,
        from: { id: STEP_USER, username: 'evening_maker' },
        chat: { id: STEP_USER },
        document: { file_id: 'step_clean_json', file_name: 'theme.json' },
      },
    });
    await bot.processUpdate({
      update_id: 21,
      callback_query: {
        id: 'cb_s7',
        from: { id: STEP_USER, username: 'evening_maker' },
        data: 'wiz:finish_now',
        message: { message_id: 29, chat: { id: STEP_USER } },
      },
    });

    const userSubs = await bot.listUserSubmissions(STEP_USER);
    assert.equal(userSubs.length, 1);
    assert.equal(userSubs[0].catalogEntry.slug, 'tikhiy-vecher');
    assert.equal(userSubs[0].status, 'pending');
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('STORAGE_MODE=github: автономная работа на VPS без ../site/, BIND_HOST=127.0.0.1, приветствие «Тематека · Themateka» и атомарный коммит в sloppyvrush/SillyTavern-Themateka', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-gh-only-'));
  const nonExistentSiteDir = path.join(tmpRoot, 'missing-site-dir');
  const dataDir = path.join(tmpRoot, 'data');
  const envFile = path.join(tmpRoot, '.env');
  await fsp.writeFile(
    envFile,
    [
      'STORAGE_MODE=github',
      'BIND_HOST=127.0.0.1',
      'PORT=18940',
      'GITHUB_REPO=sloppyvrush/SillyTavern-Themateka',
      'GITHUB_BRANCH=main',
      'TELEGRAM_BOT_TOKEN=<REDACTED>',
      'GITHUB_TOKEN=<REDACTED>',
    ].join('\n'),
    'utf8',
  );

  // 1. Проверяем парсинг owner/repo и старт сервиса без TELEGRAM_BOT_TOKEN (без crash-loop!)
  const parsedRepo = parseGitHubRepoSpec('', 'sloppyvrush/SillyTavern-Themateka');
  assert.equal(parsedRepo.owner, 'sloppyvrush');
  assert.equal(parsedRepo.repo, 'SillyTavern-Themateka');

  const svc = await startService({
    envPath: envFile,
    PORT: '18949',
    SITE_DIR: nonExistentSiteDir,
    DATA_DIR: dataDir,
    TELEGRAM_BOT_TOKEN: '<REDACTED>',
    GITHUB_TOKEN: '<REDACTED>',
  });

  try {
    assert.equal(svc.config.bindHost, '127.0.0.1');
    assert.equal(svc.config.storageMode, 'github');
    assert.equal(svc.config.github.owner, 'sloppyvrush');
    assert.equal(svc.config.github.repo, 'SillyTavern-Themateka');
    assert.equal(
      svc.config.publicBaseUrl,
      'https://sloppyvrush.github.io/SillyTavern-Themateka',
    );

    const health1 = await fetch('http://127.0.0.1:18949/api/health').then((r) => r.json());
    assert.equal(health1.ok, true);
    assert.equal(health1.storageMode, 'github');
    assert.equal(health1.telegramConfigured, false);
    assert.equal(health1.catalogVersion, 'empty');
  } finally {
    await svc.shutdown();
  }

  // 2. Проверяем полный цикл модерации и приветствие «Тематека · Themateka» в STORAGE_MODE=github без локального site/
  const ADMIN_ID = 900100200;
  const CREATOR_ID = 300400500;
  const ghConfig = loadConfig({
    envPath: envFile,
    SITE_DIR: nonExistentSiteDir,
    DATA_DIR: dataDir,
    STORAGE_MODE: 'github',
    GITHUB_REPO: 'sloppyvrush/SillyTavern-Themateka',
    GITHUB_BRANCH: 'main',
    GITHUB_TOKEN: 'ghp_mock_autonomous_token',
    TELEGRAM_BOT_TOKEN: '999888:MOCK_TG_TOKEN',
    ADMIN_TELEGRAM_ID: String(ADMIN_ID),
  });

  const remoteSeedCatalog = {
    schemaVersion: 1,
    catalogVersion: '2026.12.17-3',
    updatedAt: '2026-12-17T12:00:00Z',
    title: 'Картотека Тем · SillyTavern',
    authors: [{ id: 'slopi', name: 'Sloppy', handle: '@Sloppy', verified: true }],
    themes: [{ id: 'potoskuem-red', slug: 'potoskuem-red', title: 'Русская тоска · Потоскуем' }],
  };

  const tgFiles = new Map();
  const tgCalls = [];
  const ghBlobs = new Map();
  let lastTreePayload = null;
  let lastCommitPayload = null;
  let patchedHeadSha = null;

  async function mockAutonomousFetch(urlStr, init = {}) {
    if (urlStr.startsWith('https://api.telegram.org/bot')) {
      const method = urlStr.split('/').pop();
      let payload = null;
      if (typeof init.body === 'string') payload = JSON.parse(init.body);
      else if (init.body instanceof FormData) {
        payload = {};
        for (const [k, v] of init.body.entries()) {
          payload[k] = typeof v === 'string' ? v : `[Blob:${v.name || 'blob'}]`;
        }
      }
      tgCalls.push({ method, payload });
      if (method === 'getFile') {
        const buf = tgFiles.get(payload.file_id);
        return new Response(
          JSON.stringify({ ok: true, result: { file_id: payload.file_id, file_size: buf.length, file_path: payload.file_id } }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: method === 'sendMediaGroup' ? [{ message_id: 1 }] : { message_id: tgCalls.length } }),
        { status: 200 },
      );
    }
    if (urlStr.startsWith('https://api.telegram.org/file/bot')) {
      return new Response(tgFiles.get(urlStr.split('/').pop()), { status: 200 });
    }
    if (urlStr.startsWith('https://api.github.com/repos/sloppyvrush/SillyTavern-Themateka/')) {
      if (urlStr.includes('/contents/site/catalog.json')) {
        const b64 = Buffer.from(JSON.stringify(remoteSeedCatalog), 'utf8').toString('base64');
        return new Response(JSON.stringify({ content: b64, encoding: 'base64' }), { status: 200 });
      }
      if (urlStr.includes('/git/ref/heads/main') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ object: { sha: 'head_main_100' } }), { status: 200 });
      }
      if (urlStr.includes('/git/commits/head_main_100')) {
        return new Response(JSON.stringify({ tree: { sha: 'tree_main_100' } }), { status: 200 });
      }
      if (urlStr.endsWith('/git/blobs') && init.method === 'POST') {
        const body = JSON.parse(init.body);
        const sha = `blob_${ghBlobs.size + 1}`;
        ghBlobs.set(sha, Buffer.from(body.content, 'base64'));
        return new Response(JSON.stringify({ sha }), { status: 201 });
      }
      if (urlStr.endsWith('/git/trees') && init.method === 'POST') {
        lastTreePayload = JSON.parse(init.body);
        return new Response(JSON.stringify({ sha: 'tree_main_101' }), { status: 201 });
      }
      if (urlStr.endsWith('/git/commits') && init.method === 'POST') {
        lastCommitPayload = JSON.parse(init.body);
        return new Response(JSON.stringify({ sha: 'commit_main_101' }), { status: 201 });
      }
      if (urlStr.includes('/git/refs/heads/main') && init.method === 'PATCH') {
        patchedHeadSha = JSON.parse(init.body).sha;
        return new Response(JSON.stringify({ ref: 'refs/heads/main' }), { status: 200 });
      }
    }
    throw new Error(`Unexpected URL in autonomous GitHub test: ${urlStr}`);
  }

  const pub = createPublisher(ghConfig, { fetchImpl: mockAutonomousFetch });
  const bot = createModerationBot(ghConfig, { publisher: pub, fetchImpl: mockAutonomousFetch });

  const packBuf = Buffer.from(
    JSON.stringify({
      packFormat: 'st-theme-gallery-pack/v1',
      meta: {
        title: 'Лунный фарфор',
        author: { name: 'Porcelain', handle: '@porcelain_ui' },
        styles: ['minimalism'],
        colors: ['light'],
        features: { animated: false, minimalism: true },
      },
      stTheme: {
        name: 'Лунный фарфор',
        chat_tint_color: '#f4f1ea',
        main_text_color: '#23201c',
        custom_css: '#chat { background: #f4f1ea; }',
      },
      previews: { desktop: TINY_PNG_DATA_URL },
    }),
    'utf8',
  );
  tgFiles.set('gh_pack_1', packBuf);

  try {
    await bot.processUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: CREATOR_ID, username: 'porcelain_ui', first_name: 'Porcelain' },
        chat: { id: CREATOR_ID },
        text: '/start',
      },
    });
    const startReply = tgCalls.at(-1);
    assert.match(startReply.payload.text, /Тематека · Themateka/);

    await bot.processUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        from: { id: CREATOR_ID, username: 'porcelain_ui', first_name: 'Porcelain' },
        chat: { id: CREATOR_ID },
        document: { file_id: 'gh_pack_1', file_name: 'theme-pack.json' },
      },
    });

    const card = tgCalls.find(
      (c) => c.method === 'sendMessage' && String(c.payload.chat_id) === String(ADMIN_ID),
    );
    const subId = card.payload.reply_markup.inline_keyboard[0][0].callback_data.split(':')[2];

    await bot.processUpdate({
      update_id: 3,
      callback_query: {
        id: 'cb_gh_ok',
        from: { id: ADMIN_ID, username: 'Sloppy' },
        data: `mod:approve:${subId}`,
        message: { message_id: 5, chat: { id: ADMIN_ID } },
      },
    });

    assert.equal(patchedHeadSha, 'commit_main_101');
    assert.ok(lastTreePayload);
    const committedPaths = lastTreePayload.tree.map((e) => e.path).sort();
    assert.deepEqual(committedPaths, [
      'site/catalog.json',
      'site/themes/lunnyy-farfor/preview-desktop.png',
      'site/themes/lunnyy-farfor/theme.json',
    ]);
    assert.match(lastCommitPayload.message, /Лунный фарфор/);

    // Папка ../site/ НЕ создавалась на диске, а локальный кэш data/catalog.cache.json обновился!
    assert.equal(fs.existsSync(nonExistentSiteDir), false);
    const cachedCat = JSON.parse(
      await fsp.readFile(path.join(dataDir, 'catalog.cache.json'), 'utf8'),
    );
    assert.equal(cachedCat.themes.length, 2);
    assert.equal(cachedCat.themes[0].slug, 'lunnyy-farfor');
    assert.equal(cachedCat.authors.length, 2);
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('bot.mjs: главное меню по /start и поток баг-репортов /bug (#БАГ_РЕПОРТ, вложения логов/скриншотов, «Взяла в работу», ответ через бота без раскрытия лички и закрытие тикета)', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-bugs-'));
  const dataDir = path.join(tmpRoot, 'data');
  const ADMIN_ID = 900111222;
  const REPORTER_ID = 400555666;

  const config = loadConfig({
    STORAGE_MODE: 'github',
    GITHUB_REPO: 'sloppyvrush/SillyTavern-Themateka',
    DATA_DIR: dataDir,
    SITE_DIR: path.join(tmpRoot, 'missing-site'),
    TELEGRAM_BOT_TOKEN: '111222:MOCK_BUG_TOKEN',
    ADMIN_TELEGRAM_ID: String(ADMIN_ID),
  });

  const tgFiles = new Map();
  const tgCalls = [];

  async function mockBugFetch(urlStr, init = {}) {
    if (urlStr.startsWith('https://api.telegram.org/bot')) {
      const method = urlStr.split('/').pop();
      let payload = null;
      if (typeof init.body === 'string') payload = JSON.parse(init.body);
      else if (init.body instanceof FormData) {
        payload = {};
        for (const [k, v] of init.body.entries()) {
          payload[k] = typeof v === 'string' ? v : `[Blob:${v.name || 'blob'}]`;
        }
      }
      tgCalls.push({ method, payload });
      if (method === 'getFile') {
        const buf = tgFiles.get(payload.file_id);
        return new Response(
          JSON.stringify({
            ok: true,
            result: { file_id: payload.file_id, file_size: buf.length, file_path: payload.file_id },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          result: method === 'sendMediaGroup' ? [{ message_id: 10 }] : { message_id: tgCalls.length + 50 },
        }),
        { status: 200 },
      );
    }
    if (urlStr.startsWith('https://api.telegram.org/file/bot')) {
      return new Response(tgFiles.get(urlStr.split('/').pop()), { status: 200 });
    }
    throw new Error(`Unexpected URL in bug flow test: ${urlStr}`);
  }

  const bot = createModerationBot(config, { fetchImpl: mockBugFetch });
  tgFiles.set('bug_screen_1', TINY_PNG_BUF);
  tgFiles.set('bug_console_json', Buffer.from(JSON.stringify({ error: 'TypeError in tracker' }), 'utf8'));

  try {
    // 1. Проверяем главное меню по /start с 3 кнопками
    await bot.processUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: REPORTER_ID, username: 'st_reader', first_name: 'Reader' },
        chat: { id: REPORTER_ID },
        text: '/start',
      },
    });
    const startMsg = tgCalls.at(-1);
    const menuRows = startMsg.payload.reply_markup.inline_keyboard;
    assert.equal(menuRows.length, 3);
    assert.match(menuRows[0][0].text, /Предложить тему в Тематеку/);
    assert.match(menuRows[1][0].text, /Баг-репорт/);
    assert.match(menuRows[2][0].text, /Открыть витрину Themateka/);
    assert.equal(menuRows[2][0].url, 'https://sloppyvrush.github.io/SillyTavern-Themateka');

    // 2. Пользователь нажимает кнопку «Баг-репорт» и выбирает проект «Внутренний мир (InnerWorld)»
    await bot.processUpdate({
      update_id: 2,
      callback_query: {
        id: 'cb_m_bug',
        from: { id: REPORTER_ID, username: 'st_reader', first_name: 'Reader' },
        data: 'menu:bug',
        message: { message_id: 51, chat: { id: REPORTER_ID } },
      },
    });
    const projPrompt = tgCalls.at(-1);
    const projBtns = projPrompt.payload.reply_markup.inline_keyboard.map((r) => r[0].text);
    assert.ok(projBtns.some((t) => t.includes('Внутренний мир (InnerWorld)')));
    assert.ok(projBtns.some((t) => t.includes('Тематека (Themateka)')));
    assert.ok(projBtns.some((t) => t.includes('Темы Sloppy для ST')));
    assert.ok(projBtns.some((t) => t.includes('Другое расширение')));

    await bot.processUpdate({
      update_id: 3,
      callback_query: {
        id: 'cb_b_proj',
        from: { id: REPORTER_ID, username: 'st_reader', first_name: 'Reader' },
        data: 'bug:proj:inner-world',
        message: { message_id: 53, chat: { id: REPORTER_ID } },
      },
    });

    // 3. Пользователь отправляет описание + скриншот + .json лог (проверяем, что .json НЕ перехватывается темой!)
    await bot.processUpdate({
      update_id: 4,
      message: {
        message_id: 4,
        from: { id: REPORTER_ID, username: 'st_reader', first_name: 'Reader' },
        chat: { id: REPORTER_ID },
        caption: 'После свайпа сообщения не обновилась карточка мыслей <script>alert(1)</script>',
        photo: [{ file_id: 'bug_screen_1', width: 800, height: 600 }],
      },
    });
    await bot.processUpdate({
      update_id: 5,
      message: {
        message_id: 5,
        from: { id: REPORTER_ID, username: 'st_reader', first_name: 'Reader' },
        chat: { id: REPORTER_ID },
        document: { file_id: 'bug_console_json', file_name: 'console-log.json' },
      },
    });

    // 4. Пользователь нажимает «📨 Отправить отчёт»
    await bot.processUpdate({
      update_id: 6,
      callback_query: {
        id: 'cb_b_send',
        from: { id: REPORTER_ID, username: 'st_reader', first_name: 'Reader' },
        data: 'bug:send',
        message: { message_id: 58, chat: { id: REPORTER_ID } },
      },
    });

    const adminBugCard = tgCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(ADMIN_ID) &&
        c.payload.text.includes('#БАГ_РЕПОРТ'),
    );
    assert.ok(adminBugCard, 'Админу должна прийти карточка #БАГ_РЕПОРТ');
    assert.match(adminBugCard.payload.text, /Внутренний мир \(InnerWorld\)/);
    assert.match(adminBugCard.payload.text, /@st_reader/);
    assert.ok(!adminBugCard.payload.text.includes('<script>'), 'XSS в описании бага обязан экранироваться');

    const adminBugBtns = adminBugCard.payload.reply_markup.inline_keyboard;
    assert.equal(adminBugBtns.length, 3);
    assert.match(adminBugBtns[0][0].text, /Взяла в работу/);
    assert.match(adminBugBtns[1][0].text, /Ответить автору через бота/);
    assert.match(adminBugBtns[2][0].text, /Закрыть тикет/);

    const bugId = adminBugBtns[0][0].callback_data.split(':')[2];
    assert.match(bugId, /^b_[a-f0-9]+$/);

    // 5. Слоппи нажимает «✅ Взяла в работу (уведомить автора)»
    await bot.processUpdate({
      update_id: 7,
      callback_query: {
        id: 'cb_bm_take',
        from: { id: ADMIN_ID, username: 'Sloppy' },
        data: `bugmod:take:${bugId}`,
        message: { message_id: 70, chat: { id: ADMIN_ID } },
      },
    });
    const tookNotice = tgCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(REPORTER_ID) &&
        c.payload.text.includes('взят в работу'),
    );
    assert.ok(tookNotice, 'Автор должен получить уведомление о взятии тикета в работу');

    // 6. Слоппи нажимает «💬 Ответить автору через бота» и отправляет ответ (без раскрытия лички!)
    await bot.processUpdate({
      update_id: 8,
      callback_query: {
        id: 'cb_bm_reply',
        from: { id: ADMIN_ID, username: 'Sloppy' },
        data: `bugmod:reply:${bugId}`,
        message: { message_id: 70, chat: { id: ADMIN_ID } },
      },
    });
    await bot.processUpdate({
      update_id: 9,
      message: {
        message_id: 15,
        from: { id: ADMIN_ID, username: 'Sloppy' },
        chat: { id: ADMIN_ID },
        text: 'Спасибо за лог! Починила обновление свайпа в v1.4.2, обнови расширение ❤️',
      },
    });

    const deliveredReply = tgCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(REPORTER_ID) &&
        c.payload.text.includes('Починила обновление свайпа'),
    );
    assert.ok(deliveredReply, 'Автор должен получить ответ Слоппи через бота');
    assert.ok(
      !deliveredReply.payload.text.includes(String(ADMIN_ID)),
      'Личный ID Слоппи никогда не должен светиться в ответе пользователю',
    );

    // 7. Слоппи закрывает тикет
    await bot.processUpdate({
      update_id: 10,
      callback_query: {
        id: 'cb_bm_close',
        from: { id: ADMIN_ID, username: 'Sloppy' },
        data: `bugmod:close:${bugId}`,
        message: { message_id: 70, chat: { id: ADMIN_ID } },
      },
    });
    const closedTicket = await bot.loadBugTicketFromDisk(bugId);
    assert.equal(closedTicket.status, 'closed');
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('STORAGE_MODE=github_ssh: пуш через Git без PAT-токена от автора sloppyvrush <> сразу в main (site/...) и gh-pages (/ + .nojekyll), плюс админ-приветствие Слоппи', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-gitssh-'));
  const bareRepo = path.join(tmpRoot, 'origin.git');
  const seedWork = path.join(tmpRoot, 'seed-work');
  const dataDir = path.join(tmpRoot, 'bot-data');

  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'sloppyvrush',
    GIT_AUTHOR_EMAIL: '',
    GIT_COMMITTER_NAME: 'sloppyvrush',
    GIT_COMMITTER_EMAIL: '',
  };

  try {
    // 1. Создаём настоящий bare-репозиторий с ветками main (site/...) и gh-pages (корень /)
    execFileSync('git', ['init', '--bare', bareRepo], { env: gitEnv });
    execFileSync('git', ['init', seedWork], { env: gitEnv });
    execFileSync('git', ['-C', seedWork, 'remote', 'add', 'origin', bareRepo], { env: gitEnv });

    const seedCat = {
      schemaVersion: 1,
      catalogVersion: '2026.12.17-1',
      updatedAt: '2026-12-17T10:00:00Z',
      title: 'Тематека · Themateka',
      botUrl: 'https://t.me/SloppyHelper_bot',
      authors: [{ id: 'slopi', name: 'Sloppy', handle: '@Sloppy', verified: true }],
      themes: [{ id: 'potoskuem-red', slug: 'potoskuem-red', title: 'Русская тоска · Потоскуем' }],
    };

    execFileSync('git', ['-C', seedWork, 'checkout', '-b', 'main'], { env: gitEnv });
    await fsp.mkdir(path.join(seedWork, 'site'), { recursive: true });
    await fsp.writeFile(path.join(seedWork, 'site', 'index.html'), '<h1>Themateka</h1>', 'utf8');
    await fsp.writeFile(
      path.join(seedWork, 'site', 'catalog.json'),
      JSON.stringify(seedCat, null, 2),
      'utf8',
    );
    execFileSync('git', ['-C', seedWork, 'add', '-A'], { env: gitEnv });
    execFileSync(
      'git',
      ['-C', seedWork, '-c', 'user.name=sloppyvrush', '-c', 'user.email=none', 'commit', '--author=sloppyvrush <>', '-m', 'init main'],
      { env: gitEnv },
    );
    execFileSync('git', ['-C', seedWork, 'push', 'origin', 'HEAD:refs/heads/main'], { env: gitEnv });

    execFileSync('git', ['-C', seedWork, 'checkout', '--orphan', 'gh-pages'], { env: gitEnv });
    execFileSync('git', ['-C', seedWork, 'rm', '-rf', '.'], { env: gitEnv });
    await fsp.writeFile(path.join(seedWork, '.nojekyll'), '', 'utf8');
    await fsp.writeFile(path.join(seedWork, 'index.html'), '<h1>Themateka Pages</h1>', 'utf8');
    await fsp.writeFile(path.join(seedWork, 'catalog.json'), JSON.stringify(seedCat, null, 2), 'utf8');
    execFileSync('git', ['-C', seedWork, 'add', '-A'], { env: gitEnv });
    execFileSync(
      'git',
      ['-C', seedWork, '-c', 'user.name=sloppyvrush', '-c', 'user.email=none', 'commit', '--author=sloppyvrush <>', '-m', 'init gh-pages'],
      { env: gitEnv },
    );
    execFileSync('git', ['-C', seedWork, 'push', 'origin', 'HEAD:refs/heads/gh-pages'], { env: gitEnv });

    // 2. Запускаем бота в режиме STORAGE_MODE=github_ssh БЕЗ GITHUB_TOKEN!
    const ADMIN_ID = 700800900;
    const CREATOR_ID = 100200300;
    const cfg = loadConfig({
      STORAGE_MODE: 'github_ssh',
      GITHUB_REPO: 'sloppyvrush/SillyTavern-Themateka',
      GITHUB_BRANCH: 'main',
      GITHUB_PAGES_BRANCH: 'gh-pages',
      GIT_REMOTE_URL: bareRepo,
      DATA_DIR: dataDir,
      SITE_DIR: path.join(tmpRoot, 'no-local-site'),
      TELEGRAM_BOT_TOKEN: '555666:MOCK_SSH_BOT_TOKEN',
      TELEGRAM_BOT_USERNAME: 'SloppyHelper_bot',
      ADMIN_TELEGRAM_ID: String(ADMIN_ID),
      GITHUB_TOKEN: '<REDACTED>',
    });

    const tgFiles = new Map();
    const tgCalls = [];
    async function mockSshBotFetch(urlStr, init = {}) {
      if (urlStr.startsWith('https://api.telegram.org/bot')) {
        const method = urlStr.split('/').pop();
        let payload = null;
        if (typeof init.body === 'string') payload = JSON.parse(init.body);
        else if (init.body instanceof FormData) {
          payload = {};
          for (const [k, v] of init.body.entries()) {
            payload[k] = typeof v === 'string' ? v : `[Blob:${v.name || 'blob'}]`;
          }
        }
        tgCalls.push({ method, payload });
        if (method === 'getFile') {
          const buf = tgFiles.get(payload.file_id);
          return new Response(
            JSON.stringify({ ok: true, result: { file_id: payload.file_id, file_size: buf.length, file_path: payload.file_id } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ ok: true, result: method === 'sendMediaGroup' ? [{ message_id: 1 }] : { message_id: tgCalls.length } }),
          { status: 200 },
        );
      }
      if (urlStr.startsWith('https://api.telegram.org/file/bot')) {
        return new Response(tgFiles.get(urlStr.split('/').pop()), { status: 200 });
      }
      throw new Error(`Unexpected HTTP fetch in github_ssh test: ${urlStr}`);
    }

    const pub = createPublisher(cfg);
    const bot = createModerationBot(cfg, { publisher: pub, fetchImpl: mockSshBotFetch });

    // Проверяем, что Слоппи видит админ-баннер по /start
    await bot.processUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: ADMIN_ID, username: 'sillysloppy', first_name: 'Sloppy' },
        chat: { id: ADMIN_ID },
        text: '/start',
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /Привет, Sloppy! Ты распознана как администратор/);

    // Креатор отправляет тему, Слоппи нажимает «Одобрить»
    const packBuf = Buffer.from(
      JSON.stringify({
        packFormat: 'st-theme-gallery-pack/v1',
        meta: {
          title: 'Зимний трамвай',
          author: { name: 'Tram', handle: '@winter_tram' },
          styles: ['doomer', 'art'],
          colors: ['amber', 'dark'],
          features: { animated: false, minimalism: false },
        },
        stTheme: {
          name: 'Зимний трамвай',
          chat_tint_color: '#1b1612',
          main_text_color: '#efe6d8',
          custom_css: '#chat { background: #1b1612; }',
        },
        previews: { desktop: TINY_PNG_DATA_URL },
      }),
      'utf8',
    );
    tgFiles.set('ssh_pack_1', packBuf);

    await bot.processUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        from: { id: CREATOR_ID, username: 'winter_tram', first_name: 'Tram' },
        chat: { id: CREATOR_ID },
        document: { file_id: 'ssh_pack_1', file_name: 'theme-pack.json' },
      },
    });

    const card = tgCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(ADMIN_ID) &&
        c.payload.reply_markup?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('mod:approve:'),
    );
    const subId = card.payload.reply_markup.inline_keyboard[0][0].callback_data.split(':')[2];

    await bot.processUpdate({
      update_id: 3,
      callback_query: {
        id: 'cb_ssh_approve',
        from: { id: ADMIN_ID, username: 'sillysloppy' },
        data: `mod:approve:${subId}`,
        message: { message_id: 10, chat: { id: ADMIN_ID } },
      },
    });

    // 3. Проверяем коммит в ветке main (site/...) и ветке gh-pages (корень / + .nojekyll)
    const mainAuthor = execFileSync(
      'git',
      ['--git-dir', bareRepo, 'log', 'main', '-1', '--format=%an <%ae>|%cn <%ce>'],
      { encoding: 'utf8' },
    ).trim();
    assert.equal(mainAuthor, 'sloppyvrush <>|sloppyvrush <>');

    const pagesAuthor = execFileSync(
      'git',
      ['--git-dir', bareRepo, 'log', 'gh-pages', '-1', '--format=%an <%ae>|%cn <%ce>'],
      { encoding: 'utf8' },
    ).trim();
    assert.equal(pagesAuthor, 'sloppyvrush <>|sloppyvrush <>');

    const mainCat = JSON.parse(
      execFileSync('git', ['--git-dir', bareRepo, 'show', 'main:site/catalog.json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(mainCat.themes.length, 2);
    assert.equal(mainCat.themes[0].slug, 'zimniy-tramvay');

    const mainThemeJson = JSON.parse(
      execFileSync(
        'git',
        ['--git-dir', bareRepo, 'show', 'main:site/themes/zimniy-tramvay/theme.json'],
        { encoding: 'utf8' },
      ),
    );
    assert.equal(mainThemeJson.name, 'Зимний трамвай');

    const pagesCat = JSON.parse(
      execFileSync('git', ['--git-dir', bareRepo, 'show', 'gh-pages:catalog.json'], {
        encoding: 'utf8',
      }),
    );
    assert.equal(pagesCat.themes.length, 2);
    assert.equal(pagesCat.themes[0].slug, 'zimniy-tramvay');

    const pagesThemeJson = JSON.parse(
      execFileSync(
        'git',
        ['--git-dir', bareRepo, 'show', 'gh-pages:themes/zimniy-tramvay/theme.json'],
        { encoding: 'utf8' },
      ),
    );
    assert.equal(pagesThemeJson.name, 'Зимний трамвай');

    const pagesIndex = execFileSync('git', ['--git-dir', bareRepo, 'show', 'gh-pages:index.html'], {
      encoding: 'utf8',
    });
    assert.match(pagesIndex, /Themateka Pages/);
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('Нормализация ТГК (@канал -> https://t.me/канал), 12 базовых категорий и 0 упоминаний FPS / fpsRating', () => {
  // 1. Ровно 12 синхронизированных базовых категорий
  assert.deepEqual(
    DEFAULT_STYLE_CATEGORIES.map((c) => c.id),
    [
      'minimalism',
      'art',
      'custom-layout',
      'doomer',
      'fantasy',
      'gothic',
      'scifi',
      'retro',
      'cozy',
      'anime',
      'fandom',
      'holiday',
    ],
  );

  // 2. Нормализация @канал и t.me/канал -> https://t.me/канал и отсечение опасных/битых ссылок
  const fromAt = normalizeAuthorChannel('@my_channel');
  assert.equal(fromAt.ok, true);
  assert.equal(fromAt.url, 'https://t.me/my_channel');
  assert.equal(fromAt.channelTitle, 'my_channel');

  const fromShort = normalizeAuthorChannel('t.me/sillysloppy');
  assert.equal(fromShort.ok, true);
  assert.equal(fromShort.url, 'https://t.me/sillysloppy');
  assert.equal(fromShort.channelTitle, 'sillysloppy');

  const fromPreview = normalizeAuthorChannel('https://t.me/s/sillysloppy');
  assert.equal(fromPreview.ok, true);
  assert.equal(fromPreview.url, 'https://t.me/sillysloppy');
  assert.equal(fromPreview.channelTitle, 'sillysloppy');

  assert.equal(normalizeAuthorChannel('javascript:alert(1)').ok, false);
  assert.equal(normalizeAuthorChannel('http://evil.example/phish').ok, false);
  assert.equal(normalizeAuthorChannel('https://t.me/').ok, false);
  assert.equal(normalizeAuthorChannel('@').ok, false);
  assert.equal(sanitizeHttpsUrl('@sillysloppy'), 'https://t.me/sillysloppy');
  assert.equal(sanitizeHttpsUrl('javascript:alert(1)'), '');

  // 3. Проверка чтения author.url + meta.suggestedCategory из theme-pack.json и отсутствия fpsRating
  const pack = parseThemePackBuffer(
    Buffer.from(
      JSON.stringify({
        packFormat: 'st-theme-gallery-pack/v1',
        meta: {
          title: 'Неоновый дождь',
          author: { name: 'CyberFox', handle: '@cyber_fox', url: '@cyber_fox_tg' },
          styles: ['scifi', 'gothic', 'anime'],
          suggestedCategory: 'Нуар / Детектив',
          colors: ['blue', 'purple'],
          features: { animated: true },
        },
        stTheme: {
          name: 'Неоновый дождь',
          chat_tint_color: '#0d1021',
          main_text_color: '#e6ecff',
          custom_css: '#chat { background: #0d1021; }',
        },
        previews: { desktop: TINY_PNG_DATA_URL },
      }),
      'utf8',
    ),
  );
  assert.equal(pack.ok, true, pack.errors.join('; '));
  assert.equal(pack.catalogEntry.author.url, 'https://t.me/cyber_fox_tg');
  assert.equal(pack.catalogEntry.author.channelTitle, 'cyber_fox_tg');
  assert.deepEqual(pack.catalogEntry.styles, ['scifi', 'gothic', 'anime']);
  assert.equal(pack.suggestedCategory, 'Нуар / Детектив');
  assert.equal('fpsRating' in pack.catalogEntry.features, false);
  assert.equal(slugifyCategoryId('Нуар / Детектив'), 'nuar-detektiv');

  // 4. В исходниках server-and-bot/*.mjs нет плашек FPS
  const prodFiles = fs
    .readdirSync(backendRoot)
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => path.join(backendRoot, f));
  for (const file of prodFiles) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(!/\b160\+\s*FPS\b|\b60\+\s*FPS\b|\b144\+\s*FPS\b/i.test(src), `Найдена плашка FPS в ${file}`);
  }
});

test('UX бота: кнопка «⬅ Назад» с сохранением черновика в /submit и /bug, шаг ТГК и оба варианта одобрения предложенной категории в main + gh-pages', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-ux-'));
  const bareRepo = path.join(tmpRoot, 'origin.git');
  const seedWork = path.join(tmpRoot, 'seed-work');
  const dataDir = path.join(tmpRoot, 'bot-data');

  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'sloppyvrush',
    GIT_AUTHOR_EMAIL: '',
    GIT_COMMITTER_NAME: 'sloppyvrush',
    GIT_COMMITTER_EMAIL: '',
  };

  try {
    execFileSync('git', ['init', '--bare', bareRepo], { env: gitEnv });
    execFileSync('git', ['init', seedWork], { env: gitEnv });
    execFileSync('git', ['-C', seedWork, 'remote', 'add', 'origin', bareRepo], { env: gitEnv });

    const seedCat = {
      schemaVersion: 1,
      catalogVersion: '2026.12.17-1',
      updatedAt: '2026-12-17T10:00:00Z',
      title: 'Тематека · Themateka',
      botUrl: 'https://t.me/SloppyHelper_bot',
      categories: DEFAULT_STYLE_CATEGORIES,
      authors: [{ id: 'slopi', name: 'Sloppy', handle: '@Sloppy', url: 'https://t.me/sillysloppy', channelTitle: 'sillysloppy', verified: true }],
      themes: [],
    };

    execFileSync('git', ['-C', seedWork, 'checkout', '-b', 'main'], { env: gitEnv });
    await fsp.mkdir(path.join(seedWork, 'site'), { recursive: true });
    await fsp.writeFile(path.join(seedWork, 'site', 'index.html'), '<h1>Themateka</h1>', 'utf8');
    await fsp.writeFile(path.join(seedWork, 'site', 'catalog.json'), JSON.stringify(seedCat, null, 2), 'utf8');
    execFileSync('git', ['-C', seedWork, 'add', '-A'], { env: gitEnv });
    execFileSync(
      'git',
      ['-C', seedWork, '-c', 'user.name=sloppyvrush', '-c', 'user.email=none', 'commit', '--author=sloppyvrush <>', '-m', 'seed main'],
      { env: gitEnv },
    );
    execFileSync('git', ['-C', seedWork, 'push', 'origin', 'HEAD:refs/heads/main'], { env: gitEnv });

    execFileSync('git', ['-C', seedWork, 'checkout', '--orphan', 'gh-pages'], { env: gitEnv });
    execFileSync('git', ['-C', seedWork, 'rm', '-rf', '.'], { env: gitEnv });
    await fsp.writeFile(path.join(seedWork, '.nojekyll'), '', 'utf8');
    await fsp.writeFile(path.join(seedWork, 'index.html'), '<h1>Themateka Pages</h1>', 'utf8');
    await fsp.writeFile(path.join(seedWork, 'catalog.json'), JSON.stringify(seedCat, null, 2), 'utf8');
    execFileSync('git', ['-C', seedWork, 'add', '-A'], { env: gitEnv });
    execFileSync(
      'git',
      ['-C', seedWork, '-c', 'user.name=sloppyvrush', '-c', 'user.email=none', 'commit', '--author=sloppyvrush <>', '-m', 'seed gh-pages'],
      { env: gitEnv },
    );
    execFileSync('git', ['-C', seedWork, 'push', 'origin', 'HEAD:refs/heads/gh-pages'], { env: gitEnv });

    const ADMIN_ID = 700100900;
    const USER_A = 200300400;
    const USER_B = 200300401;

    const cfg = loadConfig({
      STORAGE_MODE: 'github_ssh',
      GITHUB_REPO: 'sloppyvrush/SillyTavern-Themateka',
      GITHUB_BRANCH: 'main',
      GITHUB_PAGES_BRANCH: 'gh-pages',
      GIT_REMOTE_URL: bareRepo,
      DATA_DIR: dataDir,
      SITE_DIR: path.join(tmpRoot, 'no-site'),
      TELEGRAM_BOT_TOKEN: '777888:MOCK_UX_TOKEN',
      TELEGRAM_BOT_USERNAME: 'SloppyHelper_bot',
      ADMIN_TELEGRAM_ID: String(ADMIN_ID),
      GITHUB_TOKEN: '<REDACTED>',
    });

    const tgFiles = new Map();
    const tgCalls = [];
    async function mockFetch(urlStr, init = {}) {
      if (urlStr.startsWith('https://api.telegram.org/bot')) {
        const method = urlStr.split('/').pop();
        let payload = null;
        if (typeof init.body === 'string') payload = JSON.parse(init.body);
        else if (init.body instanceof FormData) {
          payload = {};
          for (const [k, v] of init.body.entries()) {
            payload[k] = typeof v === 'string' ? v : `[Blob:${v.name || 'blob'}]`;
          }
        }
        tgCalls.push({ method, payload });
        if (method === 'getFile') {
          const buf = tgFiles.get(payload.file_id);
          return new Response(
            JSON.stringify({ ok: true, result: { file_id: payload.file_id, file_size: buf.length, file_path: payload.file_id } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({ ok: true, result: method === 'sendMediaGroup' ? [{ message_id: 1 }] : { message_id: tgCalls.length + 10 } }),
          { status: 200 },
        );
      }
      if (urlStr.startsWith('https://api.telegram.org/file/bot')) {
        return new Response(tgFiles.get(urlStr.split('/').pop()), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    }

    const pub = createPublisher(cfg);
    const bot = createModerationBot(cfg, { publisher: pub, fetchImpl: mockFetch });

    const flattenButtons = (kb) => (kb?.inline_keyboard || []).flat().map((b) => b.text);
    const hasBackButton = (kb) => flattenButtons(kb).some((t) => t.includes('⬅ Назад'));

    // --- А. Проверка «⬅ Назад» и сохранения черновика в /bug ---
    await bot.processUpdate({
      update_id: 1,
      message: { message_id: 1, from: { id: USER_A, username: 'noir_maker', first_name: 'Noir' }, chat: { id: USER_A }, text: '/bug' },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup), 'Шаг 1 /bug должен содержать кнопку «⬅ Назад»');

    await bot.processUpdate({
      update_id: 2,
      callback_query: {
        id: 'cb_bug_p',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'bug:proj:themateka',
        message: { message_id: 11, chat: { id: USER_A } },
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup), 'Шаг 2 /bug должен содержать кнопку «⬅ Назад»');

    await bot.processUpdate({
      update_id: 3,
      message: {
        message_id: 2,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        text: 'Кнопка фильтра чуть съехала на узком экране',
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    // Нажимаем «⬅ Назад» из описания бага к выбору проекта — выбранный проект сохранён и показан «Сейчас указано: ...»!
    await bot.processUpdate({
      update_id: 4,
      callback_query: {
        id: 'cb_bug_back',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'bug:back',
        message: { message_id: 12, chat: { id: USER_A } },
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /Сейчас указано:.*Тематека/);
    assert.ok(flattenButtons(tgCalls.at(-1).payload.reply_markup).some((t) => t.includes('Далее')));

    // Возвращаемся через «Далее» — текст описания тоже сохранён!
    await bot.processUpdate({
      update_id: 5,
      callback_query: {
        id: 'cb_bug_next',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'bug:next_collect',
        message: { message_id: 12, chat: { id: USER_A } },
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /Сейчас указано:.*Кнопка фильтра чуть съехала/);

    // --- Б. Полный пошаговый /submit с возвратами «⬅ Назад», шагом ТГК (@канал -> https://t.me/канал) и предложением новой категории ---
    tgFiles.set('ux_prev_pc', TINY_PNG_BUF);
    tgFiles.set(
      'ux_theme_json',
      Buffer.from(JSON.stringify({ name: 'Дождь на Фонтанке', chat_tint_color: '#14161d', custom_css: '#chat { color: #d8dce8; }' }), 'utf8'),
    );

    await bot.processUpdate({
      update_id: 10,
      message: { message_id: 10, from: { id: USER_A, username: 'noir_maker', first_name: 'Noir' }, chat: { id: USER_A }, text: '/submit' },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 11,
      callback_query: {
        id: 'cb_w_start',
        from: { id: USER_A, username: 'noir_maker', first_name: 'Noir' },
        data: 'wiz:start_steps',
        message: { message_id: 20, chat: { id: USER_A } },
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup), 'Шаг названия должен иметь «⬅ Назад»');

    // Вводим черновик названия с опечаткой
    await bot.processUpdate({
      update_id: 12,
      message: {
        message_id: 12,
        from: { id: USER_A, username: 'noir_maker', first_name: 'Noir' },
        chat: { id: USER_A },
        text: 'Опечатка в названии | Старое описание',
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup), 'Шаг автора должен иметь «⬅ Назад»');

    // Нажимаем «⬅ Назад» к названию, видим «Сейчас указано: Опечатка в названии» и исправляем название!
    await bot.processUpdate({
      update_id: 13,
      callback_query: {
        id: 'cb_w_back1',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'wiz:back',
        message: { message_id: 22, chat: { id: USER_A } },
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /Сейчас указано:.*Опечатка в названии/);

    await bot.processUpdate({
      update_id: 14,
      message: {
        message_id: 14,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        text: 'Дождь на Фонтанке | Детективная тема с мокрым асфальтом',
      },
    });

    // Вводим название/ник креатора -> попадаем на шаг ТГ-канала (ТГК)
    await bot.processUpdate({
      update_id: 15,
      message: {
        message_id: 15,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        text: 'Noir Studio | @noir_maker',
      },
    });
    const channelStepMsg = tgCalls.at(-1);
    assert.match(channelStepMsg.payload.text, /Отправь ссылку на твой Telegram-канал \/ группу/);
    assert.ok(hasBackButton(channelStepMsg.payload.reply_markup));
    assert.ok(flattenButtons(channelStepMsg.payload.reply_markup).some((t) => t.includes('Пропустить (нет канала)')));

    // Пробуем прислать javascript: ссылку — бот режет её и оставляет на шаге канала!
    await bot.processUpdate({
      update_id: 16,
      message: {
        message_id: 16,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        text: 'javascript:alert(1)',
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /⛔/);

    // Отправляем @noir_tg_club -> автоматически превращается в https://t.me/noir_tg_club и открывает 12 категорий + «➕ Предложить свою категорию»!
    await bot.processUpdate({
      update_id: 17,
      message: {
        message_id: 17,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        text: '@noir_tg_club',
      },
    });
    const stylesMsg = tgCalls.at(-1);
    assert.match(stylesMsg.payload.text, /https:\/\/t\.me\/noir_tg_club/);
    const styleBtns = flattenButtons(stylesMsg.payload.reply_markup);
    assert.ok(hasBackButton(stylesMsg.payload.reply_markup));
    assert.ok(styleBtns.some((t) => t.includes('➕ Предложить свою категорию')));
    assert.ok(styleBtns.some((t) => t.includes('Готика / Дарк')));
    assert.ok(styleBtns.some((t) => t.includes('Киберпанк / Sci-Fi')));
    assert.ok(styleBtns.some((t) => t.includes('Ретро / Винтаж / Y2K')));
    assert.ok(styleBtns.some((t) => t.includes('Уютные / Пастель')));
    assert.ok(styleBtns.some((t) => t.includes('Аниме / Новелла')));
    assert.ok(styleBtns.some((t) => t.includes('Игры / Фандомы')));

    // Проверим «⬅ Назад» с категорий обратно на ТГК — ссылка https://t.me/noir_tg_club сохранена, нажимаем «Далее»!
    await bot.processUpdate({
      update_id: 18,
      callback_query: {
        id: 'cb_w_back_ch',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'wiz:back',
        message: { message_id: 25, chat: { id: USER_A } },
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /Сейчас указано:.*https:\/\/t\.me\/noir_tg_club/);

    await bot.processUpdate({
      update_id: 19,
      callback_query: {
        id: 'cb_w_next_st',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'wiz:next',
        message: { message_id: 25, chat: { id: USER_A } },
      },
    });

    // Выбираем стандартную категорию gothic + нажимаем «➕ Предложить свою категорию» -> «Нуар / Детектив»
    await bot.processUpdate({
      update_id: 20,
      callback_query: {
        id: 'cb_w_gothic',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'wiz:style:gothic',
        message: { message_id: 25, chat: { id: USER_A } },
      },
    });
    await bot.processUpdate({
      update_id: 21,
      callback_query: {
        id: 'cb_w_sug',
        from: { id: USER_A, username: 'noir_maker' },
        data: 'wiz:suggest_cat',
        message: { message_id: 25, chat: { id: USER_A } },
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 22,
      message: {
        message_id: 22,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        text: 'Нуар / Детектив',
      },
    });
    assert.match(tgCalls.at(-1).payload.text, /Нуар \/ Детектив/);

    // Проходим цвета, флаги, превью ПК, пропуск мобильного превью, JSON темы и отправку
    await bot.processUpdate({
      update_id: 23,
      callback_query: { id: 'cb_st_done', from: { id: USER_A }, data: 'wiz:styles_done', message: { message_id: 30, chat: { id: USER_A } } },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 24,
      callback_query: { id: 'cb_cl_done', from: { id: USER_A }, data: 'wiz:colors_done', message: { message_id: 30, chat: { id: USER_A } } },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 25,
      callback_query: { id: 'cb_fl_done', from: { id: USER_A }, data: 'wiz:flags_done', message: { message_id: 30, chat: { id: USER_A } } },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 26,
      message: {
        message_id: 26,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        photo: [{ file_id: 'ux_prev_pc', width: 1280, height: 720 }],
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 27,
      callback_query: { id: 'cb_sk_mob', from: { id: USER_A }, data: 'wiz:skip_mobile_preview', message: { message_id: 32, chat: { id: USER_A } } },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 28,
      message: {
        message_id: 28,
        from: { id: USER_A, username: 'noir_maker' },
        chat: { id: USER_A },
        document: { file_id: 'ux_theme_json', file_name: 'theme.json' },
      },
    });
    assert.ok(hasBackButton(tgCalls.at(-1).payload.reply_markup));

    await bot.processUpdate({
      update_id: 29,
      callback_query: { id: 'cb_fin', from: { id: USER_A }, data: 'wiz:finish_now', message: { message_id: 35, chat: { id: USER_A } } },
    });

    // --- В. Проверяем карточку модерации для Слоппи: уведомление о новой категории и ДВЕ кнопки одобрения ---
    const modCardA = tgCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(ADMIN_ID) &&
        c.payload.text.includes('Дождь на Фонтанке'),
    );
    assert.ok(modCardA, 'Слоппи должна получить карточку модерации');
    assert.ok(
      modCardA.payload.text.includes('💡 Креатор предложил добавить новую категорию: «Нуар / Детектив»'),
    );
    assert.ok(modCardA.payload.text.includes('https://t.me/noir_tg_club'));
    assert.ok(!/FPS/i.test(modCardA.payload.text), 'В карточке модерации не должно быть FPS');

    const modBtnsA = flattenButtons(modCardA.payload.reply_markup);
    assert.ok(modBtnsA.includes('✅ Одобрить + добавить категорию'));
    assert.ok(modBtnsA.includes('✅ Одобрить (без новой категории)'));
    assert.ok(modBtnsA.some((t) => t.includes('На доработку')));
    assert.ok(modBtnsA.some((t) => t.includes('Отклонить')));

    const approveCatData = modCardA.payload.reply_markup.inline_keyboard[0][0].callback_data;
    assert.match(approveCatData, /^mod:approve_cat:s_[a-f0-9]+$/);

    // Вариант 1: Слоппи нажимает «✅ Одобрить + добавить категорию» -> категория добавляется в catalog.categories[] и theme.styles[] в main + gh-pages!
    await bot.processUpdate({
      update_id: 30,
      callback_query: {
        id: 'cb_mod_add_cat',
        from: { id: ADMIN_ID, username: 'sillysloppy' },
        data: approveCatData,
        message: { message_id: 40, chat: { id: ADMIN_ID } },
      },
    });

    const mainCatAfterA = JSON.parse(
      execFileSync('git', ['--git-dir', bareRepo, 'show', 'main:site/catalog.json'], { encoding: 'utf8' }),
    );
    const pagesCatAfterA = JSON.parse(
      execFileSync('git', ['--git-dir', bareRepo, 'show', 'gh-pages:catalog.json'], { encoding: 'utf8' }),
    );
    assert.ok(
      mainCatAfterA.categories.some((c) => c.id === 'nuar-detektiv' && c.label === 'Нуар / Детектив'),
      'Новая категория должна появиться в main:site/catalog.json -> categories[]',
    );
    assert.ok(
      pagesCatAfterA.categories.some((c) => c.id === 'nuar-detektiv' && c.label === 'Нуар / Детектив'),
      'Новая категория должна появиться в gh-pages:catalog.json -> categories[]',
    );
    assert.ok(mainCatAfterA.themes[0].styles.includes('nuar-detektiv'));
    assert.equal(mainCatAfterA.themes[0].author.url, 'https://t.me/noir_tg_club');
    assert.equal(mainCatAfterA.themes[0].author.channelTitle, 'noir_tg_club');
    assert.equal('fpsRating' in mainCatAfterA.themes[0].features, false);

    // --- Г. Вариант 2: Второй креатор присылает theme-pack.json с meta.suggestedCategory, а Слоппи нажимает «✅ Одобрить (без новой категории)» ---
    const packB = Buffer.from(
      JSON.stringify({
        packFormat: 'st-theme-gallery-pack/v1',
        meta: {
          title: 'Летний ветер',
          author: { name: 'Breeze', handle: '@breeze_ui', url: 't.me/breeze_themes' },
          styles: ['cozy', 'nuar-detektiv'], // динамическая категория из catalog.categories[] тоже подхватывается!
          suggestedCategory: 'Сверхредкий жанр',
          colors: ['green', 'light'],
        },
        stTheme: {
          name: 'Летний ветер',
          chat_tint_color: '#eef5ef',
          main_text_color: '#203024',
          custom_css: '#chat { background: #eef5ef; }',
        },
        previews: { desktop: TINY_PNG_DATA_URL },
      }),
      'utf8',
    );
    tgFiles.set('pack_b', packB);

    await bot.processUpdate({
      update_id: 31,
      message: {
        message_id: 31,
        from: { id: USER_B, username: 'breeze_ui', first_name: 'Breeze' },
        chat: { id: USER_B },
        document: { file_id: 'pack_b', file_name: 'theme-pack.json' },
      },
    });

    const modCardB = tgCalls.find(
      (c) =>
        c.method === 'sendMessage' &&
        String(c.payload.chat_id) === String(ADMIN_ID) &&
        c.payload.text.includes('Летний ветер'),
    );
    assert.ok(
      modCardB.payload.text.includes('💡 Креатор предложил добавить новую категорию: «Сверхредкий жанр»'),
    );
    const approveNoCatData = modCardB.payload.reply_markup.inline_keyboard[1][0].callback_data;
    assert.match(approveNoCatData, /^mod:approve_nocat:s_[a-f0-9]+$/);

    await bot.processUpdate({
      update_id: 32,
      callback_query: {
        id: 'cb_mod_no_cat',
        from: { id: ADMIN_ID, username: 'sillysloppy' },
        data: approveNoCatData,
        message: { message_id: 50, chat: { id: ADMIN_ID } },
      },
    });

    const mainCatAfterB = JSON.parse(
      execFileSync('git', ['--git-dir', bareRepo, 'show', 'main:site/catalog.json'], { encoding: 'utf8' }),
    );
    assert.equal(
      mainCatAfterB.categories.some((c) => c.label === 'Сверхредкий жанр'),
      false,
      'При нажатии «Одобрить (без новой категории)» предложенная категория НЕ должна добавляться в catalog.categories[]',
    );
    const breezeTheme = mainCatAfterB.themes.find((t) => t.slug === 'letniy-veter');
    assert.ok(breezeTheme);
    assert.deepEqual(breezeTheme.styles, ['cozy', 'nuar-detektiv']);
    assert.equal(breezeTheme.author.url, 'https://t.me/breeze_themes');
    assert.equal(breezeTheme.author.channelTitle, 'breeze_themes');
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('stats: лайки и скачивания — только темы из каталога, один лайк на clientId, скачивание раз в сутки, без хранения IP и clientId в открытом виде', async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'sttg-stats-'));
  const siteDir = path.join(tmpRoot, 'site');
  const dataDir = path.join(tmpRoot, 'data');
  await fsp.mkdir(siteDir, { recursive: true });
  await fsp.writeFile(path.join(siteDir, 'index.html'), '<!doctype html>', 'utf8');
  await fsp.writeFile(
    path.join(siteDir, 'catalog.json'),
    JSON.stringify({ schemaVersion: 1, catalogVersion: '1', themes: [{ id: 'demo-a' }, { id: 'demo-b' }] }),
    'utf8',
  );
  const config = loadConfig({ HOST: '127.0.0.1', PORT: '0', SITE_DIR: siteDir, DATA_DIR: dataDir, TELEGRAM_ENABLED: 'false', STATS_SALT: 'test-salt' });
  config.port = 0;
  const srv = createGalleryServer(config);
  const addr = await srv.listen();
  const base = `http://127.0.0.1:${addr.port}`;
  const post = (p, body) =>
    fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const clientA = '6a1f0c2e-1111-4a2b-9c3d-aaaaaaaaaaaa';
  const clientB = '6a1f0c2e-2222-4a2b-9c3d-bbbbbbbbbbbb';
  try {
    const pre = await fetch(`${base}/api/stats`, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-methods') || '', /POST/);

    const empty = await (await fetch(`${base}/api/stats`)).json();
    assert.deepEqual(empty.themes, { 'demo-a': { likes: 0, downloads: 0 }, 'demo-b': { likes: 0, downloads: 0 } });

    let r = await (await post('/api/stats/like', { themeId: 'demo-a', clientId: clientA })).json();
    assert.equal(r.likes, 1);
    r = await (await post('/api/stats/like', { themeId: 'demo-a', clientId: clientA })).json();
    assert.equal(r.likes, 1, 'повторный лайк того же clientId не накручивает');
    r = await (await post('/api/stats/like', { themeId: 'demo-a', clientId: clientB })).json();
    assert.equal(r.likes, 2);
    r = await (await post('/api/stats/like', { themeId: 'demo-a', clientId: clientB, like: false })).json();
    assert.equal(r.likes, 1, 'лайк можно снять');

    r = await (await post('/api/stats/download', { themeId: 'demo-b', clientId: clientA })).json();
    r = await (await post('/api/stats/download', { themeId: 'demo-b', clientId: clientA })).json();
    assert.equal(r.downloads, 1, 'скачивание считается раз в сутки на клиента');

    assert.equal((await post('/api/stats/like', { themeId: 'nope', clientId: clientA })).status, 400);
    assert.equal((await post('/api/stats/like', { themeId: 'demo-a', clientId: 'x' })).status, 400);
    assert.equal((await post('/api/stats/like', { themeId: '<script>', clientId: clientA })).status, 400);
    const big = await fetch(`${base}/api/stats/like`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(5000) }).catch(() => ({ status: 413 }));
    assert.ok([400, 413].includes(big.status));

    const mine = await (await fetch(`${base}/api/stats?client=${clientA}`)).json();
    assert.deepEqual(mine.liked, ['demo-a']);
    assert.deepEqual(mine.themes['demo-a'], { likes: 1, downloads: 0 });

    await srv.flushStats();
    const onDisk = await fsp.readFile(path.join(dataDir, 'stats.json'), 'utf8');
    assert.ok(!onDisk.includes(clientA), 'clientId не хранится в открытом виде');
    assert.ok(!onDisk.includes('127.0.0.1'), 'IP не сохраняется');
  } finally {
    await srv.close();
    await fsp.rm(tmpRoot, { recursive: true, force: true });
  }
});
