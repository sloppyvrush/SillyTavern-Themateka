# Бэкенд каталога и Telegram-бот модерации (`server-and-bot/`)

Легковесный сервис на чистом **Node.js 20+** (0 сторонних `npm`-зависимостей) для одного VPS:
- раздаёт статическую веб-витрину (`../site/`), `GET /catalog.json`, темы и обои с заголовками **`Access-Control-Allow-Origin: *`**, `Cross-Origin-Resource-Policy: cross-origin`, `ETag` (`304 Not Modified`) и `Cache-Control`;
- принимает заявки от креаторов в Telegram (`/submit` — одним файлом `theme-pack.json` / `.zip` или пошаговым диалогом);
- автоматически проверяет безопасность на входе (отсутствие BOM, лимиты веса, валидность JSON, баланс `{}`, раскрытие CSS-эскейпов, запрет `@import`, внешних `url(https://...)`, JS-схем, `<script>` внутри SVG и поддельных картинок);
- присылает админу (`ADMIN_TELEGRAM_ID`) альбом превьюшек и карточку модерации с кнопками **`[✅ Одобрить и опубликовать]`**, **`[💬 На доработку]`**, **`[❌ Отклонить]`**;
- публикует тему в 1 клик на VPS (`STORAGE_MODE=vps`), в GitHub-репозиторий (`STORAGE_MODE=github`) или сразу в оба места (`STORAGE_MODE=vps+github`).

## Быстрый старт

1. Скопируйте `.env.example` в `.env` и укажите `TELEGRAM_BOT_TOKEN` и `ADMIN_TELEGRAM_ID`:
   ```bash
   cp .env.example .env
   ```
2. Запустите единый сервис (HTTP-витрина + бот):
   ```bash
   node index.mjs
   ```
   *(Можно также запускать раздельно: только HTTP-сервер `node server.mjs` или только Telegram-бота `node bot.mjs`.)*

3. Проверка синтаксиса и автотесты:
   ```bash
   npm run check
   npm test
   ```

Полное описание архитектуры, режимов `VPS` / `GitHub Pages` и инструкции по деплою с `Caddy` / `Nginx` / `systemd` — в корневом файле [`../ARCHITECTURE_RU.md`](../ARCHITECTURE_RU.md).
