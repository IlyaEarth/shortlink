# LinkShortener

Учебный проект: сокращатель ссылок на Node.js и TypeScript.
Backend-first, минимальный React-фронт. Написан за месяц по дням —
план и прогресс в [`lessons/`](lessons/), подробная теория в
[`theory/`](theory/), база знаний по технологиям в [`knowledge/`](knowledge/).

## Что делает сервис

Длинный URL:

```
https://example.com/articles/very-long-url?campaign=spring2026
```

превращается в короткий:

```
http://localhost:3000/aBc3dEf7
```

**Как это работает:**

1. Ты вставляешь длинную ссылку и жмёшь кнопку.
2. Сервис даёт короткую: `localhost:3000/aBc3dEf7`.
3. Ты отправляешь её другу.
4. Друг открывает её.
5. Наш сервер находит длинную ссылку по коду и говорит браузеру: «иди сюда».
6. Браузер открывает длинную ссылку.

## Возможности

- создание короткой ссылки (`POST /api/links`), опциональный срок жизни;
- редирект по коду (`GET /:code`) — 302, без кэширования браузером;
- просмотр (`GET /api/links/:id`) и деактивация (`PATCH /api/links/:id`);
- короткий код: 8 символов, алфавит [a-zA-Z0-9], криптостойкий генератор
  (`node:crypto`), уникальный индекс в БД, повторные попытки при коллизии;
- валидация входа на runtime (zod): только http/https, длина ≤ 2048;
- Redis-кэш (cache-aside, TTL по сроку ссылки, инвалидация при деактивации);
- деградация при падении Redis: сервис работает напрямую с БД, не падает;
- health checks (`/health/live`, `/health/ready`), единый формат ошибок;
- структурированные логи (Pino), graceful shutdown по SIGTERM;
- CI (GitHub Actions): typecheck, lint, тесты на каждый push;
- два окружения (dev/stage) + балансировка: две реплики за Nginx;
- нагрузочное тестирование k6: ~19 000 RPS на двух репликах (локально).

## API

| Метод и путь | Назначение |
|--------------|------------|
| `POST /api/links` | создать ссылку `{ targetUrl, expiresAt? }` → 201 |
| `GET /api/links/:id` | информация о ссылке |
| `PATCH /api/links/:id` | деактивировать |
| `GET /:code` | редирект 302 на целевой URL |
| `GET /health/live` | процесс жив (без проверки зависимостей) |
| `GET /health/ready` | готов обслуживать (проверяет БД; 503 если нет) |

## Архитектура

```
  браузер (веб-форма / переход по коду)
        │
  React SPA (web/, Vite) ──API──► Nginx :8080 (reverse proxy + балансировка)
                                        │
                              ┌─────────┴─────────┐
                              ▼                   ▼
                        Express app1        Express app2      ← 2 реплики
                              └─────────┬─────────┘
                    ┌───────────────────┼───────────────────┐
                    ▼                   ▼
              Redis 8 (кэш)      PostgreSQL 17 (истина)
              cache-aside        через Prisma 7
```

Все состояние вынесено из процессов (кэш в Redis, данные в Postgres) —
реплики взаимозаменяемы (stateless).

## Стек

Node.js 26 LTS · TypeScript 7 (strict) · Express 5 · zod · PostgreSQL 17 ·
Prisma 7 (`@prisma/adapter-pg`) · Redis 8 · Pino · React 19 · Redux Toolkit ·
Docker Compose · Nginx · GitHub Actions · Jest + Testcontainers · k6.

## Запуск локально

Требуется: Node.js ≥ 26 (`server/.nvmrc`), Docker Desktop.

```bash
# 1. База данных и кэш (из корня репозитория)
cp .env.example .env          # при необходимости поправь креды
docker compose up -d          # postgres + redis

# 2. API
cd server
npm ci
npx prisma7 migrate deploy    # применить миграции
npx prisma7 generate          # сгенерировать клиент
npm run dev                   # http://localhost:3000

# 3. Веб-интерфейс
cd web
npm ci
npm run dev                   # http://localhost:5173
```

Проверка: `curl localhost:3000/health/ready` → `{"status":"ok"}`.

## Тесты и нагрузка

```bash
cd server && npm test                    # unit + интеграционные (Testcontainers)
k6 run k6/redirects.js                   # нагрузка на одну реплику
k6 run k6/redirects-lb.js                # нагрузка через Nginx (2 реплики)
./scripts/smoke.sh http://localhost:8080 # smoke-тест развёртывания
```

## Два окружения и балансировка

```bash
# stage (изолированный деплой)
docker compose -f docker-compose.stage.yml up -d

# lb (две реплики за Nginx)
docker compose -f docker-compose.lb.yml up -d
```

Каждое окружение — отдельный compose-проект: свои порты, сети, volumes,
базы. Изоляция проверена экспериментами (убийство реплики, падение Redis).

## Структура репозитория

```
server/    Express API: routes/, services/, schemas/, lib/, prisma/, tests/
web/       React SPA (Vite)
k6/        нагрузочные сценарии
nginx/     конфиг балансировщика
scripts/   smoke.sh
lessons/   учебный план по дням (задания, критерии, вопросы)
theory/    подробная теория к каждому дню
knowledge/ база знаний по технологиям (docker, postgres, redis, ...)
agents/    промпты ИИ-ассистентов для обучения (reviewer, examiner, ...)
```

## Безопасность и ограничения

Проект учебный и живёт в закрытом локальном окружении. Сознательно
отсутствует: аутентификация, rate limiting, антифишинговые меры. Публичный
запуск сокращателя без них недопустим: сервис перенаправляет на произвольные
адреса и иначе станет инструментом маскировки фишинга. Секреты хранятся
только в `.env` (в git не коммитятся); сгенерированный код Prisma-клиента
не является источником и в git не коммитится.

Ограничения измерений: нагрузочные тесты проведены локально (генератор
на той же машине, что и сервис) — цифры для сравнения конфигураций
между собой, не для прогноза production-нагрузки.
