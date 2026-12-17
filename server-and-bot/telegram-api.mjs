/**
 * Легковесный клиент Telegram Bot API без внешних npm-зависимостей (на встроенных fetch / FormData / Blob Node.js 20+).
 */

export class TelegramApiClient {
  constructor(token, { fetchImpl = globalThis.fetch, apiBase = 'https://api.telegram.org' } = {}) {
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.apiBase = apiBase.replace(/\/+$/, '');
  }

  get baseBotUrl() {
    return `${this.apiBase}/bot${this.token}`;
  }

  get baseFileUrl() {
    return `${this.apiBase}/file/bot${this.token}`;
  }

  sanitizeSecret(msg) {
    const str = String(msg || '');
    return this.token ? str.replaceAll(this.token, '<REDACTED>') : str;
  }

  async callJson(method, payload = {}, { signal } = {}) {
    let res;
    try {
      res = await this.fetchImpl(`${this.baseBotUrl}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (netErr) {
      throw new Error(`Telegram API ${method} network error: ${this.sanitizeSecret(netErr.message)}`);
    }

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const desc = this.sanitizeSecret(data?.description || `HTTP ${res.status}`);
      const err = new Error(`Telegram API ${method} failed: ${desc}`);
      err.code = data?.error_code || res.status;
      throw err;
    }
    return data.result;
  }

  async callMultipart(method, formData, { signal } = {}) {
    let res;
    try {
      res = await this.fetchImpl(`${this.baseBotUrl}/${method}`, {
        method: 'POST',
        body: formData,
        signal,
      });
    } catch (netErr) {
      throw new Error(
        `Telegram API ${method} (multipart) network error: ${this.sanitizeSecret(netErr.message)}`,
      );
    }

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const desc = this.sanitizeSecret(data?.description || `HTTP ${res.status}`);
      const err = new Error(`Telegram API ${method} (multipart) failed: ${desc}`);
      err.code = data?.error_code || res.status;
      throw err;
    }
    return data.result;
  }

  async getMe() {
    return this.callJson('getMe');
  }

  async getUpdates({ offset = 0, timeout = 25, signal } = {}) {
    return this.callJson(
      'getUpdates',
      {
        offset,
        timeout,
        allowed_updates: ['message', 'callback_query'],
      },
      { signal },
    );
  }

  async setWebhook({ url, secretToken = '' }) {
    return this.callJson('setWebhook', {
      url,
      ...(secretToken ? { secret_token: secretToken } : {}),
      allowed_updates: ['message', 'callback_query'],
    });
  }

  async deleteWebhook() {
    return this.callJson('deleteWebhook', { drop_pending_updates: false });
  }

  async sendMessage({
    chatId,
    text,
    parseMode = 'HTML',
    replyMarkup = undefined,
    disableWebPagePreview = true,
  }) {
    return this.callJson('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: parseMode,
      disable_web_page_preview: disableWebPagePreview,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  async editMessageText({
    chatId,
    messageId,
    text,
    parseMode = 'HTML',
    replyMarkup = undefined,
    disableWebPagePreview = true,
  }) {
    return this.callJson('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: parseMode,
      disable_web_page_preview: disableWebPagePreview,
      ...(replyMarkup !== undefined ? { reply_markup: replyMarkup } : {}),
    });
  }

  async answerCallbackQuery({ callbackQueryId, text = '', showAlert = false }) {
    return this.callJson('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
      show_alert: showAlert,
    });
  }

  /**
   * Отправляет альбом изображений (превью ПК + превью телефона + опционально обои)
   * бинарными буферами через multipart/form-data (`attach://fileN`).
   */
  async sendMediaGroup({ chatId, photos }) {
    if (!Array.isArray(photos) || photos.length === 0) return [];

    const form = new FormData();
    form.append('chat_id', String(chatId));

    const mediaSpec = photos.map((item, idx) => {
      const field = `photo${idx}`;
      const blob = new Blob([item.buffer], { type: item.mime || 'image/jpeg' });
      form.append(field, blob, item.filename || `preview-${idx}.jpg`);
      return {
        type: 'photo',
        media: `attach://${field}`,
        ...(item.caption
          ? { caption: item.caption.slice(0, 1024), parse_mode: item.parseMode || 'HTML' }
          : {}),
      };
    });

    form.append('media', JSON.stringify(mediaSpec));
    return this.callMultipart('sendMediaGroup', form);
  }

  /**
   * Отправляет документ (например, проверенный `theme.json` к карточке модерации).
   */
  async sendDocument({
    chatId,
    buffer,
    filename,
    mime = 'application/json',
    caption = '',
    parseMode = 'HTML',
    replyMarkup = undefined,
  }) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('document', new Blob([buffer], { type: mime }), filename);
    if (caption) {
      form.append('caption', caption.slice(0, 1024));
      form.append('parse_mode', parseMode);
    }
    if (replyMarkup) {
      form.append('reply_markup', JSON.stringify(replyMarkup));
    }
    return this.callMultipart('sendDocument', form);
  }

  /**
   * Безопасно скачивает файл из Telegram с предварительной проверкой лимита размера.
   */
  async downloadFile(fileId, maxBytes = 25 * 1024 * 1024) {
    const fileMeta = await this.callJson('getFile', { file_id: fileId });
    if (fileMeta.file_size && fileMeta.file_size > maxBytes) {
      throw new Error(
        `Файл слишком большой (${(fileMeta.file_size / 1024 / 1024).toFixed(2)} МБ > лимита ${(maxBytes / 1024 / 1024).toFixed(1)} МБ)`,
      );
    }
    if (!fileMeta.file_path) {
      throw new Error('Telegram не вернул file_path для скачивания файла');
    }

    const res = await this.fetchImpl(`${this.baseFileUrl}/${fileMeta.file_path}`);
    if (!res.ok) {
      throw new Error(`Ошибка загрузки файла из Telegram (HTTP ${res.status})`);
    }

    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length > maxBytes) {
      throw new Error(
        `Скачанный файл превышает лимит ${(maxBytes / 1024 / 1024).toFixed(1)} МБ`,
      );
    }
    return { buffer: buf, filePath: fileMeta.file_path };
  }
}
