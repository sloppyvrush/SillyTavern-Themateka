import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Читает .env файл в формате KEY=VALUE без сторонних зависимостей.
 * Не перезаписывает переменные, уже переданные через окружение процесса.
 */
export function loadDotEnv(envPath = path.join(__dirname, '.env'), { applyToProcessEnv = false } = {}) {
  if (!fs.existsSync(envPath)) return {};
  let raw;
  try {
    raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EACCES') return {};
    throw err;
  }
  const parsed = {};

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    parsed[key] = value;
    if (applyToProcessEnv && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  return parsed;
}

function toInt(val, fallback) {
  const n = Number.parseInt(String(val ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function toBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return fallback;
}

function isPlaceholder(val) {
  if (!val) return true;
  const s = String(val).trim();
  return s === '' || s.includes('<REDACTED>') || s.includes('YOUR_');
}

export function parseGitHubRepoSpec(rawOwner, rawRepo) {
  let owner = String(rawOwner || '').trim();
  let repo = String(rawRepo || 'SillyTavern-Themateka')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  if (repo.includes('/')) {
    const parts = repo.split('/').filter(Boolean);
    if (parts.length >= 2) {
      if (!owner) owner = parts[0];
      repo = parts[1];
    }
  }

  return {
    owner,
    repo,
    fullName: owner && repo ? `${owner}/${repo}` : repo,
  };
}

/**
 * Собирает проверенный объект конфигурации сервиса.
 */
export function loadConfig(overrides = {}) {
  const hasCustomEnvPath = Boolean(overrides.envPath);
  const resolvedEnvPath = hasCustomEnvPath
    ? path.resolve(String(overrides.envPath))
    : path.join(__dirname, '.env');
  const dotEnvVars = loadDotEnv(resolvedEnvPath, { applyToProcessEnv: false });
  const env = hasCustomEnvPath
    ? { ...process.env, ...dotEnvVars, ...overrides }
    : { ...dotEnvVars, ...process.env, ...overrides };

  const storageMode = String(env.STORAGE_MODE || 'vps').trim().toLowerCase();
  if (!['vps', 'github', 'github_ssh', 'vps+github'].includes(storageMode)) {
    throw new Error(
      `Некорректный STORAGE_MODE="${storageMode}". Допустимые значения: vps | github | github_ssh | vps+github`,
    );
  }

  const telegramMode = String(env.TELEGRAM_MODE || 'polling').trim().toLowerCase();
  if (!['polling', 'webhook'].includes(telegramMode)) {
    throw new Error(
      `Некорректный TELEGRAM_MODE="${telegramMode}". Допустимые значения: polling | webhook`,
    );
  }

  let defaultSiteDir = '../site';
  if (
    !fs.existsSync(path.resolve(__dirname, '../site')) &&
    fs.existsSync(path.resolve(__dirname, './site'))
  ) {
    defaultSiteDir = './site';
  }

  const siteDir = path.resolve(__dirname, String(env.SITE_DIR || defaultSiteDir));
  const dataDir = path.resolve(__dirname, String(env.DATA_DIR || './data'));

  const adminIdsRaw = isPlaceholder(env.ADMIN_TELEGRAM_ID) ? '' : String(env.ADMIN_TELEGRAM_ID);
  const adminIds = adminIdsRaw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id));

  const botToken = isPlaceholder(env.TELEGRAM_BOT_TOKEN)
    ? ''
    : String(env.TELEGRAM_BOT_TOKEN).trim();

  const githubToken = isPlaceholder(env.GITHUB_TOKEN)
    ? ''
    : String(env.GITHUB_TOKEN).trim();

  const webhookSecret = isPlaceholder(env.TELEGRAM_WEBHOOK_SECRET)
    ? ''
    : String(env.TELEGRAM_WEBHOOK_SECRET).trim();

  const botUsername = String(env.TELEGRAM_BOT_USERNAME || 'SloppyHelper_bot')
    .trim()
    .replace(/^@/, '');

  const bindHost = String(env.BIND_HOST || env.HOST || '127.0.0.1').trim();
  const port = toInt(env.PORT, 8787);
  const ghSpec = parseGitHubRepoSpec(env.GITHUB_OWNER, env.GITHUB_REPO);

  const isGithubOnly = storageMode === 'github' || storageMode === 'github_ssh';
  const defaultPublicBaseUrl =
    isGithubOnly && ghSpec.owner && ghSpec.repo
      ? `https://${ghSpec.owner.toLowerCase()}.github.io/${ghSpec.repo}`
      : `http://127.0.0.1:${port}`;

  const rawPublicBase = isPlaceholder(env.PUBLIC_BASE_URL) ? '' : String(env.PUBLIC_BASE_URL).trim();
  const publicBaseUrl = (rawPublicBase || defaultPublicBaseUrl).replace(/\/+$/, '');

  const deployKeyPath = isPlaceholder(env.GIT_DEPLOY_KEY_PATH)
    ? ''
    : path.resolve(__dirname, String(env.GIT_DEPLOY_KEY_PATH).trim());
  const knownHostsPath = isPlaceholder(env.GIT_KNOWN_HOSTS_PATH)
    ? ''
    : path.resolve(__dirname, String(env.GIT_KNOWN_HOSTS_PATH).trim());
  const defaultRemoteUrl =
    ghSpec.owner && ghSpec.repo
      ? `ssh://git@ssh.github.com:443/${ghSpec.owner}/${ghSpec.repo}.git`
      : '';
  const gitRemoteUrl = isPlaceholder(env.GIT_REMOTE_URL)
    ? defaultRemoteUrl
    : String(env.GIT_REMOTE_URL).trim();

  return {
    rootDir: __dirname,
    envPath: resolvedEnvPath,
    host: bindHost,
    bindHost,
    port,
    publicBaseUrl,
    siteDir,
    dataDir,
    storageMode,
    telegram: {
      enabled: toBool(env.TELEGRAM_ENABLED, true),
      token: botToken,
      username: botUsername,
      botUrl: `https://t.me/${botUsername}`,
      adminIds,
      primaryAdminId: adminIds[0] || '',
      mode: telegramMode,
      webhookSecret,
    },
    github: {
      token: githubToken,
      owner: ghSpec.owner,
      repo: ghSpec.repo,
      fullName: ghSpec.fullName,
      branch: String(env.GITHUB_BRANCH || 'main').trim(),
      pagesBranch: String(env.GITHUB_PAGES_BRANCH ?? 'gh-pages').trim(),
      sitePrefix: String(env.GITHUB_SITE_PREFIX ?? 'site')
        .trim()
        .replace(/^\/+|\/+$/g, ''),
      deployKeyPath,
      knownHostsPath,
      remoteUrl: gitRemoteUrl,
      workDir: path.join(dataDir, 'git-mirror'),
    },
    stats: {
      enabled: toBool(env.STATS_ENABLED, true),
      salt: isPlaceholder(env.STATS_SALT) ? '' : String(env.STATS_SALT || '').trim(),
      ipActionsPerHour: toInt(env.STATS_IP_ACTIONS_PER_HOUR, 120),
    },
    limits: {
      maxThemeJsonBytes: toInt(env.MAX_THEME_JSON_BYTES, 5 * 1024 * 1024),
      maxPreviewBytes: toInt(env.MAX_PREVIEW_BYTES, 5 * 1024 * 1024),
      maxWallpaperBytes: toInt(env.MAX_WALLPAPER_BYTES, 12 * 1024 * 1024),
      maxPackBytes: toInt(env.MAX_PACK_BYTES, 25 * 1024 * 1024),
      maxPendingPerUser: toInt(env.MAX_PENDING_PER_USER, 3),
      rateLimitPerMinute: toInt(env.RATE_LIMIT_PER_MINUTE, 180),
    },
  };
}
