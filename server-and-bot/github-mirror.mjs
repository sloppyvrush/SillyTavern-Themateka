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
