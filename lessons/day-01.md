# День 1. Каркас: Express + React + PostgreSQL

Статус: закрыт (коммит `chore: day 1 — project skeleton`, запушено на GitHub)

Цель: воспроизводимый каркас двух приложений — Express 5 со strict TS и React 19
с Redux Toolkit, плюс PostgreSQL в Docker Compose.

## Итоговые версии (зафиксированы после ревью)

- Node 26 LTS (`.nvmrc`: `26`, `engines.node`: `>=26`)
- express 5.3.0, zod 4.6.7
- TypeScript 7, ESLint 10, tsx, Prettier (singleQuote)
- Корневой `package.json` — УДАЛЁН (артефакт `npm init`, сервер и web самодостаточны)
- `.prettierrc` живёт в корне (один конфиг на монорепо)
- Скрипт `start`: `node dist/index.js` (не `dist.js`!)
- docker-compose: postgres:17-alpine, volume pgdata, БЕЗ healthcheck (отложен на день 2)

## Файлы

- `server/`: package.json (type: module, скрипты dev/build/start/typecheck/lint/format),
  tsconfig.json (strict, NodeNext), `.nvmrc`, `src/index.ts` с `/health/live`
- `web/`: Vite react-ts + @reduxjs/toolkit + react-redux
- Корень: `.gitignore` (node_modules, dist, .env, web/dist), `.env` + `.env.example`
  (POSTGRES_USER/PASSWORD/DB), `docker-compose.yml`, `README.md`

## Ключевые команды

```bash
docker compose up -d
docker compose ps                      # postgres Up
cd server && npm run dev               # dev-сервер на :3000
curl localhost:3000/health/live        # {"status":"ok"}
```

## Заметки на будущее (выводы из ревью дня)

- Команду `docker compose` запускать только из корня репозитория.
- `npm start` после `npm run build` — отдельный путь исполнения, проверять оба.
- Docker Desktop на Mac должен быть запущен до любых docker-команд.
- GitHub: репозиторий private, push после каждого закрытого дня.
