# День 11. Docker: multi-stage Dockerfile и не-root пользователь

Статус: закрыт (2026-12-03: образ 183MB, ready 200 из контейнера,
whoami=node, .env не в образе, полный цикл 302 через контейнер;
у пользователя была опечатка в имени образа — разобрано)

Время: 2–2.5 часа.

Цель: приложение упаковано в Docker-образ, который собирается одной
командой, весит немного (multi-stage), и работает не от root. Образ —
билет в неделю 3: без него нет CI/CD, стендов и двух реплик.

## Теория (кратко, подробно в `theory/day-11.md`)

**Multi-stage.** Сборке нужны dev-зависимости (typescript, tsx, jest,
prisma CLI) — сотни мегабайт. Рантайму нужны только production-зависимости
и скомпилированный JS. Multi-stage Dockerfile: одна стадия собирает,
другая — чистая, берёт из первой только результат. Образ в 3–5 раз легче.

**Не root.** Контейнер, работающий от root, при уязвимости даёт атакующему
root. В образах node есть готовый пользователь `node` (uid 1000) —
переключаемся на него одной строкой `USER node`. Ноль цены, плюс к
безопасности.

**Слои и кэш.** Docker кэширует слои: если package.json не изменился,
`npm ci` не перезапускается. Порядок COPY имеет значение: сначала
манифесты (редко меняются), потом код (часто).

**.dockerignore.** Аналог .gitignore для контекста сборки: без него
в образ утекут node_modules, .env, тесты — и размер вырастет, и секреты
утекут. `.env` в образе = секрет в реестре образов навсегда.

## Задание

### 1. `.dockerignore` — `server/.dockerignore`

```bash
cat > .dockerignore <<'EOF'
node_modules
dist
.env
tests
coverage
*.log
EOF
```

### 2. Dockerfile — `server/Dockerfile`

Три стадии: deps (установка зависимостей) → build (генерация Prisma +
компиляция) → runtime (только прод). Пиши по этой схеме (сверь пути с
своим проектом — у нас всё в `server/`):

```dockerfile
# ── стадия 1: зависимости ──
FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ── стадия 2: сборка ──
FROM node:26-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json prisma7.config.ts ./
COPY prisma ./prisma
COPY src ./src
RUN npx prisma7 generate && npm run build

# ── стадия 3: рантайм (только прод) ──
FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://localhost:3000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
```

Обрати внимание на три вещи: `USER node` (не root), `npm ci --omit=dev`
(без dev-зависимостей), healthcheck через fetch (Node 26 умеет без
дополнительных пакетов).

### 3. Сборка

```bash
cd ~/Documents/shortlink/server
docker build -t linkshortener:dev .
```

Первая сборка — несколько минут (тянет базовый образ, ставит зависимости).
Смотри на кэш: повторная сборка без изменений — секунды.

Проверь размер:

```bash
docker images linkshortener:dev
```

Запиши размер — сравним с «наивным» образом позже (в theory).

### 4. Запуск контейнера рядом с БД

Контейнер приложения должен видеть postgres и redis. Они в сети
`shortlink_default`. Запускаем наш контейнер В ТУ ЖЕ СЕТЬ — и тогда
`localhost` для него больше не хост, а сам контейнер (помнишь день 2?),
поэтому DATABASE_URL теперь через имя сервиса:

```bash
docker run --rm -d --name app-dev \
  --network shortlink_default \
  -p 3001:3000 \
  -e DATABASE_URL="postgresql://linkuser:localdev123@postgres:5432/linkshortener" \
  -e REDIS_URL="redis://redis:6379" \
  linkshortener:dev
```

Обрати внимание на три адреса: `postgres` и `redis` — имена сервисов
в compose-сети (не localhost!), порт хоста 3001 (3000 занят dev-сервером).

### 5. Проверка

```bash
curl -i localhost:3001/health/live     # 200
curl -i localhost:3001/health/ready    # 200 — БД и Redis видны из контейнера!
CODE=$(curl -s -X POST localhost:3001/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://docker.example.com"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
curl -i localhost:3001/$CODE           # 302 — полный цикл в контейнере
docker logs app-dev | head -3          # JSON-логи pino
docker stop app-dev
```

Если ready даёт 503 — приложение в контейнере не видит БД. Проверь:
`docker network inspect shortlink_default` (контейнеры в одной сети?),
DATABASE_URL (имя сервиса, не localhost?).

### 6. Коммит и push

```bash
cd ~/Documents/shortlink
git add server/Dockerfile server/.dockerignore
git status
git commit -m "feat: multi-stage Dockerfile, non-root user, healthcheck"
git push
```

## Критерии готовности

- [ ] `docker build` проходит, образ собран
- [ ] Размер образа записан (сравним с theory)
- [ ] Контейнер запускается, `/health/ready` → 200 (БД видна!)
- [ ] Полный цикл POST → 302 работает через контейнер
- [ ] `docker exec app-dev whoami` → `node` (не root)
- [ ] `.env` НЕ в образе: `docker run --rm linkshortener:dev ls -la /app | grep env` → пусто
- [ ] Коммит запушен

## Способ проверки (прислать в чат)

Вывод: `docker images linkshortener:dev` (размер), `curl -i
localhost:3001/health/ready`, `docker exec app-dev whoami` (пока
контейнер жив), одна строка `docker logs`.

## Вопросы для самопроверки

1. Почему dev-зависимости не нужны в финальном образе? Что бы было,
   если бы `npm ci` без `--omit=dev`?
2. Зачем `USER node`? Что даёт root в контейнере атакующему?
3. Почему DATABASE_URL в контейнере — `postgres:5432`, а не
   `localhost:5432`? (День 2, маршрут 1.)
4. Что кэширует Docker при повторной сборке и почему порядок COPY важен?
5. Почему `.dockerignore` — это не только размер, но и безопасность?
