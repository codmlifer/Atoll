# Сервер тривог

Cloudflare Worker, через який Atoll отримує тривоги alerts.in.ua. Ключ API зберігається тільки в секретах Cloudflare: [правила сервісу](https://devs.alerts.in.ua/) забороняють вшивати його в програму.

## Розгортання

Потрібен безкоштовний обліковий запис Cloudflare. З цієї папки (`server/alerts`):

1. `npx wrangler login`
2. `npx wrangler deploy` — покаже адресу `https://atoll-alerts.<ваш-піддомен>.workers.dev`
3. `npx wrangler secret put ALERTS_TOKEN` — вставити ключ
4. Адресу з `/v1/stream` на кінці записати у `FEED_URL` в `services/air-alert.js`

Зміна ключа — лише крок 3, оновлювати Atoll не треба.

## Перевірка

- `curl -N https://…workers.dev/v1/stream` — за кілька секунд має прийти `event: state`.
- Локально: створити `.dev.vars` з рядком `ALERTS_TOKEN=…` (файл у `.gitignore`), запустити `npx wrangler dev`, а Atoll — зі змінною `ATOLL_ALERTS_URL=http://localhost:8787/v1/stream`.
- Помилки опитування: `npx wrangler tail`.
