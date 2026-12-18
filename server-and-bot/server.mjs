import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { loadConfig } from './config.mjs';
import { createStatsStore, readJsonBody } from './stats.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.txt', '.svg']);

function applyCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-None-Match, If-Modified-Since');
  res.setHeader('Access-Control-Expose-Headers', 'ETag, Last-Modified, X-Catalog-Version, Content-Length');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function applySecurityHeaders(res, ext) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  if (ext === '.html') {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
    );
  } else if (ext === '.svg') {
    // Даже если в статике окажется декоративный SVG сайта, браузер никогда не выполнит в нём JS
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
}

function matchesIfNoneMatch(headerVal, etag) {
  if (!headerVal) return false;
  if (headerVal.trim() === '*') return true;
  const candidates = headerVal.split(',').map((s) => s.trim().replace(/^W\//i, ''));
  const cleanTarget = etag.replace(/^W\//i, '');
  return candidates.includes(cleanTarget);
}

/**
 * Создаёт HTTP-сервер раздачи веб-витрины (`../site/`), `catalog.json`, тем и обоев,
 * а также опционального вебхука Telegram-бота.
 */
export function createGalleryServer(config, { onTelegramWebhook = null } = {}) {
  const siteRoot = path.resolve(config.siteDir);
  const dataRoot = path.resolve(config.dataDir);
  const etagCache = new Map(); // filePath -> { mtimeMs, size, sha, gzippedBuf, rawBuf }
  const rateMap = new Map(); // ip -> { count, resetAt }
  const startedAt = Date.now();

  let cachedCatalogMeta = { version: 'unknown', count: 0, mtimeMs: 0, sourcePath: '', ids: new Set() };

  function invalidateCache() {
    etagCache.clear();
    cachedCatalogMeta = { version: 'unknown', count: 0, mtimeMs: 0, sourcePath: '', ids: new Set() };
  }

  function checkRateLimit(req) {
    const limit = config.limits?.rateLimitPerMinute || 180;
    const ip = clientIp(req);
    const now = Date.now();

    let bucket = rateMap.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + 60_000 };
      rateMap.set(ip, bucket);
    }
    bucket.count += 1;

    if (rateMap.size > 5000) {
      for (const [k, v] of rateMap.entries()) {
        if (now >= v.resetAt) rateMap.delete(k);
      }
    }
    return bucket.count <= limit;
  }

  const isGithubOnlyMode =
    config.storageMode === 'github' || config.storageMode === 'github_ssh';

  async function readCatalogMeta() {
    const cacheCatPath = path.join(dataRoot, 'catalog.cache.json');
    const siteCatPath = path.join(siteRoot, 'catalog.json');
    const candidates = isGithubOnlyMode
      ? [cacheCatPath, siteCatPath]
      : [siteCatPath, cacheCatPath];

    for (const catPath of candidates) {
      try {
        const st = await fsp.stat(catPath);
        if (st.mtimeMs === cachedCatalogMeta.mtimeMs && catPath === cachedCatalogMeta.sourcePath) {
          return cachedCatalogMeta;
        }
        const raw = await fsp.readFile(catPath, 'utf8');
        const doc = JSON.parse(raw.replace(/^\uFEFF/, ''));
        cachedCatalogMeta = {
          version: String(doc.catalogVersion || doc.version || '1.0.0'),
          count: Array.isArray(doc.themes) ? doc.themes.length : 0,
          mtimeMs: st.mtimeMs,
          sourcePath: catPath,
          ids: new Set(
            (Array.isArray(doc.themes) ? doc.themes : [])
              .map((t) => String(t?.id || ''))
              .filter(Boolean),
          ),
        };
        return cachedCatalogMeta;
      } catch {
        // try next candidate
      }
    }
    return { version: 'empty', count: 0, mtimeMs: 0, sourcePath: '', ids: new Set() };
  }

  // Общие счётчики лайков и скачиваний (см. stats.mjs)
  const stats =
    config.stats?.enabled === false
      ? null
      : createStatsStore({
          dataDir: dataRoot,
          salt: config.stats?.salt || '',
          ipActionsPerHour: config.stats?.ipActionsPerHour || 120,
          getValidThemeIds: async () => (await readCatalogMeta()).ids || new Set(),
        });

  /**
   * IP посетителя для лимитов. Заголовкам прокси верим только когда запрос пришёл с этого же
   * сервера (nginx/Caddy на 127.0.0.1): иначе любой мог бы подставить себе чужой X-Forwarded-For
   * и обойти лимиты. Берём X-Real-IP, а если его нет — последний адрес в X-Forwarded-For
   * (его дописывает сам прокси, первые клиент может подделать).
   */
  function clientIp(req) {
    const direct = String(req.socket?.remoteAddress || 'unknown');
    const fromLoopback = direct === '127.0.0.1' || direct === '::1' || direct === '::ffff:127.0.0.1';
    if (!fromLoopback) return direct;
    const realIp = String(req.headers['x-real-ip'] || '').trim();
    if (realIp) return realIp.slice(0, 64);
    const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
    return (chain[chain.length - 1] || direct).slice(0, 64);
  }

  function sendJson(res, status, obj) {
    applyCorsHeaders(res);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  async function handleStats(req, res, pathname, parsedUrl) {
    if (!stats) {
      sendJson(res, 404, { ok: false, error: 'Stats disabled' });
      return;
    }
    if (pathname === '/api/stats' && (req.method === 'GET' || req.method === 'HEAD')) {
      const client = parsedUrl.searchParams.get('client') || '';
      const body = { ok: true, themes: await stats.summary(), liked: client ? await stats.liked(client) : [] };
      sendJson(res, 200, body);
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.status || 400, { ok: false, error: err.message });
      return;
    }
    const ip = clientIp(req);
    const result =
      pathname === '/api/stats/like'
        ? await stats.like({ themeId: body.themeId, clientId: body.clientId, like: body.like !== false, ip })
        : pathname === '/api/stats/download'
          ? await stats.download({ themeId: body.themeId, clientId: body.clientId, ip })
          : { ok: false, status: 404, error: 'Not Found' };
    sendJson(res, result.ok ? 200 : result.status || 400, result);
  }

  async function serveStaticFile(
    req,
    res,
    absPath,
    { isCatalog = false, hasVersionQuery = false, allowedRoot = siteRoot } = {},
  ) {
    let stat;
    try {
      stat = await fsp.stat(absPath);
      if (stat.isDirectory()) {
        absPath = path.join(absPath, 'index.html');
        stat = await fsp.stat(absPath);
      }
    } catch {
      applyCorsHeaders(res);
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
      return;
    }

    // Повторная защита от выхода за пределы разрешённого корня через симлинки
    const realRoot = await fsp.realpath(allowedRoot).catch(() => allowedRoot);
    const realTarget = await fsp.realpath(absPath).catch(() => absPath);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      applyCorsHeaders(res);
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
      return;
    }

    const ext = path.extname(absPath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    applyCorsHeaders(res);
    applySecurityHeaders(res, ext);

    let cacheControl;
    if (isCatalog) {
      // Клиенты SillyTavern всегда мгновенно проверяют ETag и подтягивают свежий каталог в ту же секунду!
      cacheControl = 'public, no-cache, must-revalidate';
      const meta = await readCatalogMeta();
      res.setHeader('X-Catalog-Version', meta.version);
    } else if (hasVersionQuery && absPath.includes(`${path.sep}themes${path.sep}`)) {
      cacheControl = 'public, max-age=31536000, immutable';
    } else if (absPath.includes(`${path.sep}themes${path.sep}`)) {
      cacheControl = 'public, max-age=3600, stale-while-revalidate=86400';
    } else {
      cacheControl = 'public, max-age=60, must-revalidate';
    }

    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('Last-Modified', stat.mtime.toUTCString());

    const acceptsGzip =
      COMPRESSIBLE_EXTS.has(ext) &&
      stat.size >= 1024 &&
      stat.size <= 8 * 1024 * 1024 &&
      /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));

    if (COMPRESSIBLE_EXTS.has(ext)) {
      res.setHeader('Vary', 'Accept-Encoding');
    }

    // Для файлов <= 8 МБ кэшируем SHA-256 ETag (и сжатый буфер для JSON/CSS/JS) по mtimeMs+size
    let entry = etagCache.get(absPath);
    if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) {
      if (stat.size <= 8 * 1024 * 1024) {
        const buf = await fsp.readFile(absPath);
        const sha = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20);
        const gzippedBuf =
          COMPRESSIBLE_EXTS.has(ext) && stat.size >= 1024 ? zlib.gzipSync(buf, { level: 6 }) : null;
        entry = {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          sha,
          rawBuf: stat.size <= 2 * 1024 * 1024 ? buf : null,
          gzippedBuf: stat.size <= 2 * 1024 * 1024 ? gzippedBuf : null,
        };
        if (etagCache.size > 400) etagCache.clear();
        etagCache.set(absPath, entry);
      } else {
        const weakTag = `${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}`;
        entry = { mtimeMs: stat.mtimeMs, size: stat.size, sha: weakTag, rawBuf: null, gzippedBuf: null };
      }
    }

    const useGzip = Boolean(acceptsGzip);
    const etag = `"${entry.sha}${useGzip ? '-gz' : ''}"`;
    res.setHeader('ETag', etag);

    if (matchesIfNoneMatch(req.headers['if-none-match'], etag)) {
      res.writeHead(304);
      res.end();
      return;
    }

    if (useGzip) {
      const gzBody = entry.gzippedBuf || zlib.gzipSync(await fsp.readFile(absPath), { level: 6 });
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Encoding': 'gzip',
        'Content-Length': gzBody.length,
      });
      if (req.method === 'HEAD') res.end();
      else res.end(gzBody);
      return;
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    if (entry.rawBuf) {
      res.end(entry.rawBuf);
      return;
    }

    const stream = fs.createReadStream(absPath);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  }

  async function handleWebhook(req, res) {
    if (!onTelegramWebhook || config.telegram.mode !== 'webhook') {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Webhook disabled' }));
      return;
    }

    const expectedSecret = config.telegram.webhookSecret;
    if (expectedSecret) {
      const gotSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      const a = Buffer.from(expectedSecret, 'utf8');
      const b = Buffer.from(gotSecret, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized webhook token' }));
        return;
      }
    }

    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Payload Too Large' }));
        return;
      }
      chunks.push(chunk);
    }

    let update;
    try {
      update = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true }));

    Promise.resolve(onTelegramWebhook(update)).catch((err) => {
      console.error('[webhook] Ошибка обработки обновления Telegram:', err);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (!checkRateLimit(req)) {
        applyCorsHeaders(res);
        res.writeHead(429, {
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': '60',
        });
        res.end(JSON.stringify({ ok: false, error: 'Too Many Requests' }));
        return;
      }

      if (req.method === 'OPTIONS') {
        applyCorsHeaders(res);
        res.writeHead(204);
        res.end();
        return;
      }

      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      let pathname;
      try {
        pathname = decodeURIComponent(parsedUrl.pathname);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Bad URI' }));
        return;
      }

      if (pathname.includes('\0')) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Invalid Path' }));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/telegram/webhook') {
        await handleWebhook(req, res);
        return;
      }

      if (pathname === '/api/stats' || pathname.startsWith('/api/stats/')) {
        await handleStats(req, res, pathname, parsedUrl);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        applyCorsHeaders(res);
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
        return;
      }

      if (pathname === '/api/health') {
        applyCorsHeaders(res);
        const meta = await readCatalogMeta();
        const body = JSON.stringify({
          ok: true,
          storageMode: config.storageMode,
          telegramConfigured: Boolean(config.telegram?.token),
          githubConfigured: Boolean(
            (config.github?.token && config.github?.owner && config.github?.repo) ||
              (config.github?.deployKeyPath && fs.existsSync(config.github.deployKeyPath)),
          ),
          catalogVersion: meta.version,
          themeCount: meta.count,
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }

      // Нормализуем алиасы /api/catalog и /site/... к корню SITE_DIR
      let relPath = pathname;
      if (relPath === '/api/catalog') {
        relPath = '/catalog.json';
      } else if (relPath === '/site' || relPath === '/site/') {
        relPath = '/index.html';
      } else if (relPath.startsWith('/site/')) {
        relPath = relPath.slice('/site'.length);
      }

      if (relPath === '/') {
        relPath = '/index.html';
      }

      // Запрет доступа к любым скрытым dot-файлам (.env, .git и т.д.)
      const segments = relPath.split('/').filter(Boolean);
      if (segments.some((seg) => seg.startsWith('.') || seg === '..')) {
        applyCorsHeaders(res);
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
        return;
      }

      const targetPath = path.resolve(siteRoot, `.${relPath}`);
      if (targetPath !== siteRoot && !targetPath.startsWith(siteRoot + path.sep)) {
        applyCorsHeaders(res);
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
        return;
      }

      const isCatalog = path.basename(targetPath).toLowerCase() === 'catalog.json';
      const hasVersionQuery = parsedUrl.searchParams.has('v');

      if (isCatalog && isGithubOnlyMode) {
        const cachedCatalogPath = path.join(dataRoot, 'catalog.cache.json');
        if (fs.existsSync(cachedCatalogPath)) {
          await serveStaticFile(req, res, cachedCatalogPath, {
            isCatalog: true,
            hasVersionQuery,
            allowedRoot: dataRoot,
          });
          return;
        }
      }

      await serveStaticFile(req, res, targetPath, { isCatalog, hasVersionQuery });
    } catch (err) {
      console.error('[server] Внутренняя ошибка запроса:', err);
      if (!res.headersSent) {
        applyCorsHeaders(res);
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      }
      res.end(JSON.stringify({ ok: false, error: 'Internal Server Error' }));
    }
  });

  return {
    server,
    invalidateCache,
    flushStats: () => stats?.flush(),
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, config.host, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          resolve(addr);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

// Прямой запуск: `node server.mjs`
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const config = loadConfig();
  const app = createGalleryServer(config);
  app.listen().then((addr) => {
    console.log(
      `[ThemeGallery HTTP] Витрина и каталог запущены на http://${addr.address}:${addr.port} (SITE_DIR=${config.siteDir})`,
    );
  });
}
