import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModerationBot } from './bot.mjs';
import { loadConfig } from './config.mjs';
import { createPublisher } from './publisher.mjs';
import { createGalleryServer } from './server.mjs';
import { TelegramApiClient } from './telegram-api.mjs';

/**
 * Единая точка запуска на одном VPS:
 * - HTTP-сервер статики веб-витрины (`../site/`), `GET /catalog.json`, тем и обоев с CORS + ETag
 * - Telegram-бот приёма и модерации тем (в режиме polling или webhook)
 * - Атомарный публикатор в 1 клик (`STORAGE_MODE = vps | vps+github | github`)
 */
export async function startService(overrides = {}) {
  const config = loadConfig(overrides);

  let galleryServer = null;
  const publisher = createPublisher(config, {
    onCatalogUpdated: () => {
      galleryServer?.invalidateCache();
    },
  });

  const telegramApi = config.telegram.token
    ? new TelegramApiClient(config.telegram.token)
    : null;

  const bot = createModerationBot(config, {
    publisher,
    telegramApi: telegramApi || undefined,
  });

  galleryServer = createGalleryServer(config, {
    onTelegramWebhook: (update) => bot.processUpdate(update),
  });

  const address = await galleryServer.listen();
  console.log(
    `[ThemeGallery] HTTP-сервер запущен: http://${address.address}:${address.port} | режим=${config.storageMode} | статика=${config.siteDir}`,
  );

  if (config.telegram.enabled && config.telegram.token) {
    if (config.telegram.mode === 'webhook') {
      const webhookUrl = `${config.publicBaseUrl}/api/telegram/webhook`;
      try {
        await telegramApi.setWebhook({
          url: webhookUrl,
          secretToken: config.telegram.webhookSecret,
        });
        console.log(`[ThemeGallery] Telegram Webhook активен: ${webhookUrl}`);
      } catch (err) {
        console.error(
          `[ThemeGallery] Не удалось зарегистрировать Telegram Webhook (${webhookUrl}): ${err.message}`,
        );
      }
    } else {
      await bot.startPolling();
    }
  } else if (config.telegram.enabled && !config.telegram.token) {
    console.log(
      `[ThemeGallery] Waiting for TELEGRAM_BOT_TOKEN in ${config.envPath || '.env'}`,
    );
  } else {
    console.log('[ThemeGallery] Telegram-бот отключён (TELEGRAM_ENABLED=false).');
  }

  const shutdown = async () => {
    bot.stopPolling();
    await galleryServer.close();
  };

  return { config, galleryServer, bot, publisher, shutdown };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  startService()
    .then(({ shutdown }) => {
      const handleSignal = (sig) => {
        console.log(`[ThemeGallery] Получен сигнал ${sig}, аккуратно завершаю работу...`);
        shutdown().finally(() => process.exit(0));
      };
      process.on('SIGINT', handleSignal);
      process.on('SIGTERM', handleSignal);
    })
    .catch((err) => {
      console.error('[ThemeGallery] Критическая ошибка запуска:', err.message);
      process.exit(1);
    });
}
