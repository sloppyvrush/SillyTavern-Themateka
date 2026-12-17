import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Клиент GitHub Git Data REST API для публикации новой темы и обновлённого `catalog.json`
 * ОДНИМ атомарным коммитом (без добавления чужих авторов в контрибьюторы репозитория!).
 */

export class GitHubMirrorClient {
  constructor(githubConfig, { fetchImpl = globalThis.fetch } = {}) {
    this.token = githubConfig.token;
    let owner = String(githubConfig.owner || '').trim();
    let repo = String(githubConfig.repo || '')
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
    this.owner = owner;
    this.repo = repo;
    this.branch = githubConfig.branch || 'main';
    this.sitePrefix = githubConfig.sitePrefix ? `${githubConfig.sitePrefix.replace(/^\/+|\/+$/g, '')}/` : '';
    this.fetchImpl = fetchImpl;
    this.apiBase = 'https://api.github.com';
  }

  sanitizeSecret(msg) {
    const str = String(msg || '');
    return this.token ? str.replaceAll(this.token, '<REDACTED>') : str;
  }

  ensureConfigured() {
    if (!this.token || !this.owner || !this.repo) {
      throw new Error(
        'GitHub зеркало не настроено: заполните GITHUB_TOKEN и GITHUB_REPO (owner/repo) в .env',
      );
    }
  }

  async request(method, endpoint, body = undefined) {
    this.ensureConfigured();
    let res;
    try {
      res = await this.fetchImpl(`${this.apiBase}${endpoint}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'SillyTavern-Themateka-Bot/1.0',
          ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (netErr) {
      throw new Error(
        `GitHub API ${method} ${endpoint} network error: ${this.sanitizeSecret(netErr.message)}`,
      );
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { message: text };
    }

    if (!res.ok) {
      const msg = this.sanitizeSecret(data?.message || `HTTP ${res.status}`);
      const err = new Error(`GitHub API ${method} ${endpoint} -> ${res.status}: ${msg}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  repoPath(relSitePath) {
    return `${this.sitePrefix}${String(relSitePath).replace(/^\/+/, '')}`;
  }

  /**
   * Загружает текущий catalog.json из репозитория (для режима STORAGE_MODE=github без локальной копии).
   */
  async fetchRemoteCatalog() {
    const pathInRepo = this.repoPath('catalog.json');
    const encodedPath = pathInRepo.split('/').map(encodeURIComponent).join('/');
    const ownerEnc = encodeURIComponent(this.owner);
    const repoEnc = encodeURIComponent(this.repo);
    try {
      const data = await this.request(
        'GET',
        `/repos/${ownerEnc}/${repoEnc}/contents/${encodedPath}?ref=${encodeURIComponent(this.branch)}`,
      );
      if (data && typeof data.content === 'string' && data.content.trim() !== '') {
        const raw = Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        return JSON.parse(raw.replace(/^\uFEFF/, ''));
      }
      if (data && typeof data.sha === 'string') {
        const blob = await this.request(
          'GET',
          `/repos/${ownerEnc}/${repoEnc}/git/blobs/${encodeURIComponent(data.sha)}`,
        );
        if (blob && typeof blob.content === 'string') {
          const raw = Buffer.from(blob.content.replace(/\s+/g, ''), 'base64').toString('utf8');
          return JSON.parse(raw.replace(/^\uFEFF/, ''));
        }
      }
    } catch (err) {
      if (err.status === 404 || err.status === 409) return null;
      throw err;
    }
    return null;
  }

  /**
   * Атомарно коммитит массив файлов `[{ relSitePath, buffer }]` одним Git-коммитом в ветку репозитория.
   */
  async commitSiteFilesAtomically(filesToCommit, commitMessage) {
    this.ensureConfigured();
    const ownerEnc = encodeURIComponent(this.owner);
    const repoEnc = encodeURIComponent(this.repo);
    const branchEnc = encodeURIComponent(this.branch);

    for (let attempt = 1; attempt <= 2; attempt++) {
      // 1. Получаем текущий HEAD ветки
      const refData = await this.request(
        'GET',
        `/repos/${ownerEnc}/${repoEnc}/git/ref/heads/${branchEnc}`,
      );
      const headCommitSha = refData.object.sha;

      // 2. Получаем базовое дерево текущего коммита
      const commitData = await this.request(
        'GET',
        `/repos/${ownerEnc}/${repoEnc}/git/commits/${headCommitSha}`,
      );
      const baseTreeSha = commitData.tree.sha;

      // 3. Создаём blob для каждого файла (бинарно-безопасно через base64)
      const treeEntries = [];
      for (const item of filesToCommit) {
        const buf = Buffer.isBuffer(item.buffer)
          ? item.buffer
          : Buffer.from(String(item.buffer), 'utf8');
        const blobData = await this.request('POST', `/repos/${ownerEnc}/${repoEnc}/git/blobs`, {
          content: buf.toString('base64'),
          encoding: 'base64',
        });
        treeEntries.push({
          path: this.repoPath(item.relSitePath),
          mode: '100644',
          type: 'blob',
          sha: blobData.sha,
        });
      }

      // 4. Создаём новое дерево поверх base_tree
      const newTree = await this.request('POST', `/repos/${ownerEnc}/${repoEnc}/git/trees`, {
        base_tree: baseTreeSha,
        tree: treeEntries,
      });

      // 5. Создаём единый атомарный коммит
      const newCommit = await this.request('POST', `/repos/${ownerEnc}/${repoEnc}/git/commits`, {
        message: commitMessage,
        tree: newTree.sha,
        parents: [headCommitSha],
      });

      // 6. Передвигаем ссылку ветки (fast-forward)
      try {
        await this.request('PATCH', `/repos/${ownerEnc}/${repoEnc}/git/refs/heads/${branchEnc}`, {
          sha: newCommit.sha,
          force: false,
        });
        return {
          commitSha: newCommit.sha,
          htmlUrl:
            newCommit.html_url ||
            `https://github.com/${this.owner}/${this.repo}/commit/${newCommit.sha}`,
        };
      } catch (err) {
        if (attempt === 1 && (err.status === 422 || err.status === 409)) {
          continue; // Конкурентное обновление ветки — повторяем поверх свежего HEAD
        }
        throw err;
      }
    }

    throw new Error('Не удалось обновить ветку GitHub после повторной попытки');
  }
}

/**
 * Беспарольный клиент публикации через Git + изолированный SSH Deploy Key репозитория
 * (БЕЗ PAT-токенов аккаунта!). Атомарно обновляет `main` (`site/...`) и ветку GitHub Pages
 * `gh-pages` (`/` + `.nojekyll`) строго от автора `sloppyvrush <>`.
 */
export class GitSshDeployClient {
  constructor(githubConfig) {
    let owner = String(githubConfig.owner || '').trim();
    let repo = String(githubConfig.repo || '')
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
    this.owner = owner;
    this.repo = repo;
    this.branch = githubConfig.branch || 'main';
    this.pagesBranch =
      githubConfig.pagesBranch !== undefined ? String(githubConfig.pagesBranch).trim() : 'gh-pages';
    this.sitePrefix = githubConfig.sitePrefix
      ? `${githubConfig.sitePrefix.replace(/^\/+|\/+$/g, '')}/`
      : '';
    this.deployKeyPath = String(githubConfig.deployKeyPath || '').trim();
    this.knownHostsPath = String(githubConfig.knownHostsPath || '').trim();
    this.remoteUrl =
      String(githubConfig.remoteUrl || '').trim() ||
      (this.owner && this.repo
        ? `ssh://git@ssh.github.com:443/${this.owner}/${this.repo}.git`
        : '');
    this.workDir = path.resolve(githubConfig.workDir || './data/git-mirror');
  }

  ensureConfigured() {
    if (!this.remoteUrl) {
      throw new Error('Git SSH деплой не настроен: укажите GITHUB_REPO (owner/repo) или GIT_REMOTE_URL');
    }
    const isRemoteSsh =
      this.remoteUrl.startsWith('git@') || this.remoteUrl.startsWith('ssh://');
    if (isRemoteSsh && !this.deployKeyPath) {
      throw new Error('Git SSH деплой не настроен: укажите GIT_DEPLOY_KEY_PATH в .env');
    }
    if (this.deployKeyPath && /["'\r\n]/.test(this.deployKeyPath)) {
      throw new Error('Некорректный путь GIT_DEPLOY_KEY_PATH');
    }
  }

  buildGitEnv() {
    const env = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'sloppyvrush',
      GIT_AUTHOR_EMAIL: '',
      GIT_COMMITTER_NAME: 'sloppyvrush',
      GIT_COMMITTER_EMAIL: '',
    };
    if (this.deployKeyPath) {
      const khOpt =
        this.knownHostsPath && !/["'\r\n]/.test(this.knownHostsPath)
          ? ` -o UserKnownHostsFile="${this.knownHostsPath}"`
          : '';
      env.GIT_SSH_COMMAND = `ssh -4 -i "${this.deployKeyPath}" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=accept-new${khOpt}`;
    }
    return env;
  }

  async git(args, { cwd = this.workDir } = {}) {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      env: this.buildGitEnv(),
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  }

  repoPath(relSitePath) {
    return `${this.sitePrefix}${String(relSitePath).replace(/^\/+/, '')}`;
  }

  async ensureRepoInitialized() {
    this.ensureConfigured();
    await fsp.mkdir(this.workDir, { recursive: true });
    const gitDir = path.join(this.workDir, '.git');
    if (!fs.existsSync(gitDir)) {
      await this.git(['init']);
      await this.git(['remote', 'add', 'origin', this.remoteUrl]);
    } else {
      await this.git(['remote', 'set-url', 'origin', this.remoteUrl]);
    }
  }

  async fetchRemoteCatalog() {
    await this.ensureRepoInitialized();
    try {
      await this.git(['fetch', '--depth=1', 'origin', this.branch]);
    } catch {
      return null;
    }
    const targetRef = `FETCH_HEAD:${this.repoPath('catalog.json')}`;
    try {
      const raw = await this.git(['show', targetRef]);
      return JSON.parse(String(raw).replace(/^\uFEFF/, ''));
    } catch {
      return null;
    }
  }

  async writeSafeFileInWorkDir(relPathInRepo, buffer) {
    const cleanRel = String(relPathInRepo).replace(/^\/+/, '');
    const dest = path.resolve(this.workDir, cleanRel);
    const root = path.resolve(this.workDir);
    if (dest !== root && !dest.startsWith(root + path.sep)) {
      throw new Error(`Блокирована запись вне git-mirror: ${cleanRel}`);
    }
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8');
    await fsp.writeFile(dest, buf);
  }

  async snapshotSubdirToMemory(subDirPath) {
    const out = [];
    if (!fs.existsSync(subDirPath)) return out;
    async function walk(cur, prefix = '') {
      const entries = await fsp.readdir(cur, { withFileTypes: true });
      for (const ent of entries) {
        const abs = path.join(cur, ent.name);
        const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
        if (ent.isDirectory()) {
          await walk(abs, rel);
        } else {
          out.push({ relPath: rel, buffer: await fsp.readFile(abs) });
        }
      }
    }
    await walk(subDirPath);
    return out;
  }

  async clearWorkingTreeExceptGit() {
    const entries = await fsp.readdir(this.workDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name === '.git') continue;
      await fsp.rm(path.join(this.workDir, ent.name), { recursive: true, force: true });
    }
  }

  async commitSiteFilesAtomically(filesToCommit, commitMessage) {
    await this.ensureRepoInitialized();

    // 1. Ветка main (файлы в site/themes/<slug>/* и site/catalog.json)
    let hasRemoteMain = true;
    try {
      await this.git(['fetch', '--depth=1', 'origin', this.branch]);
    } catch {
      hasRemoteMain = false;
    }

    if (hasRemoteMain) {
      await this.git(['checkout', '-f', '-B', this.branch, 'FETCH_HEAD']);
      await this.git(['reset', '--hard', 'FETCH_HEAD']);
      await this.git(['clean', '-fd']);
    } else {
      await this.git(['checkout', '--orphan', this.branch]);
      await this.git(['rm', '-rf', '--ignore-unmatch', '.']);
      await this.clearWorkingTreeExceptGit();
    }

    for (const item of filesToCommit) {
      await this.writeSafeFileInWorkDir(this.repoPath(item.relSitePath), item.buffer);
    }

    await this.git(['add', '-A']);
    const mainStatus = (await this.git(['status', '--porcelain'])).trim();
    if (mainStatus) {
      await this.git([
        '-c',
        'user.name=sloppyvrush',
        '-c',
        'user.email=none',
        'commit',
        '--author=sloppyvrush <>',
        '-m',
        commitMessage,
      ]);
      await this.git(['push', 'origin', `HEAD:refs/heads/${this.branch}`]);
    }
    const mainSha = (await this.git(['rev-parse', 'HEAD'])).trim();

    // Делаем снимок папки site/ на случай, если ветки gh-pages на origin ещё не было
    const siteSubdirPath = this.sitePrefix
      ? path.join(this.workDir, this.sitePrefix.replace(/\/+$/, ''))
      : this.workDir;
    let seedSiteFiles = [];

    // 2. Ветка gh-pages (содержимое site/ прямо в корне / + .nojekyll для GitHub Pages!)
    let pagesSha = null;
    if (this.pagesBranch && this.pagesBranch !== this.branch) {
      let hasRemotePages = true;
      try {
        await this.git(['fetch', '--depth=1', 'origin', this.pagesBranch]);
      } catch {
        hasRemotePages = false;
      }

      if (hasRemotePages) {
        await this.git(['checkout', '-f', '-B', this.pagesBranch, 'FETCH_HEAD']);
        await this.git(['reset', '--hard', 'FETCH_HEAD']);
        await this.git(['clean', '-fd']);
      } else {
        seedSiteFiles = await this.snapshotSubdirToMemory(siteSubdirPath);
        await this.git(['checkout', '--orphan', this.pagesBranch]);
        await this.git(['rm', '-rf', '--ignore-unmatch', '.']);
        await this.clearWorkingTreeExceptGit();
        for (const seed of seedSiteFiles) {
          await this.writeSafeFileInWorkDir(seed.relPath, seed.buffer);
        }
      }

      await this.writeSafeFileInWorkDir('.nojekyll', Buffer.from('', 'utf8'));
      for (const item of filesToCommit) {
        await this.writeSafeFileInWorkDir(item.relSitePath, item.buffer);
      }

      await this.git(['add', '-A']);
      const pagesStatus = (await this.git(['status', '--porcelain'])).trim();
      if (pagesStatus) {
        await this.git([
          '-c',
          'user.name=sloppyvrush',
          '-c',
          'user.email=none',
          'commit',
          '--author=sloppyvrush <>',
          '-m',
          commitMessage,
        ]);
        await this.git(['push', 'origin', `HEAD:refs/heads/${this.pagesBranch}`]);
      }
      pagesSha = (await this.git(['rev-parse', 'HEAD'])).trim();
    }

    return {
      commitSha: mainSha,
      pagesCommitSha: pagesSha,
      htmlUrl:
        this.owner && this.repo
          ? `https://github.com/${this.owner}/${this.repo}/commit/${mainSha}`
          : mainSha,
    };
  }
}
