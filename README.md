# LinkShortener

Учебный проект: сокращатель ссылок на Node.js и TypeScript.
Backend-first, минимальный React-фронт. Пишется по дням в течение месяца
— план в [`lessons/`](lessons/), подробная теория в [`theory/`](theory/).

## Что делает сервис

Длинный URL:

```
https://example.com/articles/very-long-url?campaign=spring2026
```

превращается в короткий:

```
http://localhost:3000/aBc3dEf7
```

**Сценарий:** владелец создаёт ссылку через веб-форму или API → получает код →
делится им → браузер получателя идёт на `GET /aBc3dEf7` → сервер отвечает
`302 Found` с заголовком `Location: <длинный URL>` → браузер сам переходит
на цель. Сервис — прозрачный посредник: принял короткое, переслал по длинному.

## Возможности

- создание короткой ссылки (`POST /api/links`), опциональный срок жизни;
- редирект по коду (`GET /:code`);
- просмотр (`GET /api/links/:id`) и деактивация (`PATCH /api/links/:id`);
- короткий код: 8 символов, алфавит [a-zA-Z0-9], криптостойкий генератор
  (`node:crypto`), уникальный индекс в БД, повторные попытки при коллизии;
- валидация входа на runtime (zod): только http/https, длина ≤ 2048;
- Redis-кэш (план, неделя 2), health checks, единый формат ошибок;
- прогон по CI и два окружения (план, неделя 3);
- две реплики за Nginx и нагрузочные тесты k6 (план, неделя 4).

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
  React SPA (web/, Vite) ──API──► Nginx (неделя 4: reverse proxy + балансировка)
                                        │
                              Express × 2 реплики (server/)
                                        │
                    ┌───────────────────┼───────────────────┐
                    ▼                   ▼
              Redis (кэш)        PostgreSQL 17 (истина)
              неделя 2           через Prisma 7
```

## Стек

Node.js 26 LTS · TypeScript (strict) · Express 5 · zod · PostgreSQL 17 ·
Prisma 7 (driver adapter `@prisma/adapter-pg`) · React 19 · Redux Toolkit ·
Docker Compose · далее: Redis, Pino, Jest + Testcontainers, k6,
GitHub Actions, Nginx.

## Запуск локально

Требуется: Node.js ≥ 26 (`server/.nvmrc`), Docker Desktop.

```bash
# 1. База данных (из корня репозитория)
cp .env.example .env          # при необходимости поправь креды
docker compose up -d

# 2. API (server/.env уже должен содержать DATABASE_URL)
cd server
npm ci
npm run dev                   # http://localhost:3000

# 3. Веб-интерфейс
cd web
npm ci
npm run dev                   # http://localhost:5173
```

Проверка: `curl localhost:3000/health/ready` → `{"status":"ok"}`.

## Структура репозитория

```
server/    Express API: routes/, services/, schemas/, lib/, prisma/
web/       React SPA (Vite)
lessons/   учебный план по дням (задания, критерии, вопросы)
theory/    подробная теория к каждому дню
agents/    промпты ИИ-ассистентов для обучения (reviewer, examiner, ...)
docker-compose.yml   PostgreSQL 17
```

## Безопасность и ограничения

Проект учебный и живёт в закрытом локальном окружении. Сознательно
отсутствует: аутентификация, rate limiting, антифишинговые меры. Публичный
запуск сокращателя без них недопустим: сервис перенаправляет на произвольные
адреса и иначе станет инструментом маскировки фишинга. Секреты хранятся
только в `.env` (в git не коммитятся); сгенерированный код Prisma-клиента
не является источником и в git не коммитится.
