# День 13. Образ с тегом SHA, два окружения, smoke-тест, откат

Статус: закрыт (2026-12-03: CI #4 зелёный — check+build; stage поднят,
миграции применены отдельным шагом, SMOKE OK; откат отработан руками,
заметка в notes.md)

Время: 2.5 часа.

Цель: CI собирает Docker-образ и тегирует его хешем коммита (SHA).
Два изолированных окружения (dev и stage) на твоей машине — разные
порты, сети, volumes, базы. После «деплоя» — smoke-тест. И план отката
на предыдущий образ.

## Теория (кратко, подробно в `theory/day-13.md`)

**Тег SHA, не latest.** `latest` — плавающий указатель: сегодня одно,
завтра другое, «а что сейчас в latest?» — неизвестно. Тег = короткий
SHA коммита (`a1b2c3d`): однозначно, воспроизводимо, откат = «возьми
предыдущий SHA». `git log --oneline` показывает, какой код в каком
образе.

**Два окружения — две вселенные.** Dev (твоя ежедневная работа) и
stage (копия «как в проде», куда деплоим образ из CI). Изоляция
полная: разные compose-проекты → разные сети, порты, volumes, базы.
Сломал stage — dev не пострадал.

**Smoke-тест после деплоя.** Быстрая проверка «сервис жив и отвечает
осмысленно»: health/ready → 200, создание ссылки → 201, редирект →
302. Не полные тесты (они в CI), а «дышит ли пациент после операции».

**Откат — это образ, не база.** Откатить Docker-образ просто: запусти
предыдущий SHA. Базу откатить сложно (миграции необратимы без
специальной подготовки). Правило: миграции пишем совместимыми
(expand-contract), чтобы старый код работал с новой схемой. Образ
откатываем свободно, базу — только вперёд.

## Задание

### 1. CI собирает образ с тегом SHA

Добавь в `.github/workflows/ci.yml` вторую джобу (после `check:`,
с отступом как у check):

```yaml
  build:
    needs: check
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Build Docker image
        run: |
          docker build -t linkshortener:${GITHUB_SHA::7} \
                       -t linkshortener:latest \
                       ./server

      - name: Show image
        run: docker images linkshortener
```

Разбор:
- `needs: check` — образ собирается ТОЛЬКО после зелёных проверок.
- `${GITHUB_SHA::7}` — первые 7 символов хеша коммита (тег SHA).
- `latest` — дополнительный тег «самый свежий», для удобства.
- Публикации в реестр пока нет (нужен registry — день с VPS или
  GitHub Container Registry; локально образ живёт на раннере и
  пропадает — для учебного CI достаточно факта сборки).

Запушь и проверь в Actions: обе джобы зелёные.

### 2. Два окружения: dev и stage

Создай два файла-описания окружений в корне:

`docker-compose.stage.yml`:

```yaml
name: shortlink-stage

services:
  app:
    image: linkshortener:latest
    ports:
      - "4000:3000"
    environment:
      DATABASE_URL: postgresql://stageuser:stagedev123@postgres:5432/shortlink_stage
      REDIS_URL: redis://redis:6379
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: stageuser
      POSTGRES_PASSWORD: stagedev123
      POSTGRES_DB: shortlink_stage
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB']
      interval: 5s
      timeout: 3s
      retries: 5
    volumes:
      - stage_pgdata:/var/lib/postgresql/data

  redis:
    image: redis:8-alpine
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
    ports:
      - "6380:6379"

volumes:
  stage_pgdata:
```

Ключи изоляции: `name: shortlink-stage` (отдельный проект → отдельная
сеть), порты 4000/6380 (не конфликтуют с dev 3000/6379), свои креды,
свой volume, `depends_on` с `condition: service_healthy` (теперь с
healthcheck'ами оно ждёт ГОТОВНОСТЬ, а не просто старт — помнишь
день 11?).

### 3. Деплой на stage (локальный, воспроизводимый)

```bash
cd ~/Documents/shortlink

# собираем образ из ТЕКУЩЕГО кода (имитация артефакта CI)
cd server && docker build -t linkshortener:latest . && cd ..

# поднимаем stage
docker compose -f docker-compose.stage.yml up -d

# миграции на stage-базу (отдельный управляемый шаг — не из реплик!)
# ВАЖНО: в чистом node:26-alpine нет ни dotenv, ни prisma — конфиг
# без dotenv создаём заранее, пакет ставим в контейнере:
cat > /tmp/prisma7-stage.config.ts <<'EOF'
import { defineConfig } from "prisma/config";
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env["DATABASE_URL"] },
});
EOF
docker run --rm --network shortlink-stage_default \
  -e DATABASE_URL="postgresql://stageuser:stagedev123@postgres:5432/shortlink_stage" \
  -v "$PWD/server/prisma:/app/prisma" \
  -v "/tmp/prisma7-stage.config.ts:/app/prisma7.config.ts" \
  -w /app node:26-alpine \
  sh -c "npm install --no-save --silent @prisma/prisma7@7 > /dev/null 2>&1 && npx prisma7 migrate deploy"
```

Последняя команда — миграции как отдельный шаг, а не из приложения
(иначе при двух репликах миграции пошли бы гонкой — помнишь правило
недели 3?).

### 4. Smoke-тест — `scripts/smoke.sh`

```bash
mkdir -p scripts
cat > scripts/smoke.sh <<'EOF'
#!/bin/bash
# smoke-тест: быстрая проверка, что сервис жив после деплоя
# usage: ./scripts/smoke.sh http://localhost:4000
set -e
BASE="${1:-http://localhost:4000}"

echo "1/3 health/ready..."
curl -sf "$BASE/health/ready" > /dev/null || { echo "FAIL: ready"; exit 1; }

echo "2/3 создать ссылку..."
CODE=$(curl -sf -X POST "$BASE/api/links" -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://smoke.example.com"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
[ -n "$CODE" ] || { echo "FAIL: create"; exit 1; }

echo "3/3 редирект..."
STATUS=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$CODE")
[ "$STATUS" = "302" ] || { echo "FAIL: redirect ($STATUS)"; exit 1; }

echo "SMOKE OK: $BASE работает"
EOF
chmod +x scripts/smoke.sh
```

Запуск:

```bash
./scripts/smoke.sh http://localhost:4000
```

Ожидаю три строки и «SMOKE OK». Если FAIL — чини до зелёного.

### 5. Откат: сценарий и проверка

Откат = запустить предыдущий образ. Отработай механику:

```bash
# собери «старую» версию с другим тегом (имитация предыдущего релиза)
cd server && docker build -t linkshortener:prev . && cd ..

# «деплой сломался» — откат:
docker compose -f docker-compose.stage.yml stop app
docker compose -f docker-compose.stage.yml up -d app
# (в реальном откате меняем image: linkshortener:prev и поднимаем)

./scripts/smoke.sh http://localhost:4000   # снова OK
```

Запиши в `lessons/notes.md` раздел «Откат»: три строки — как откатить
образ (image: prev + up -d), почему база не откатывается миграциями
назад, какое правило миграций это компенсирует (совместимость схемы).

### 6. Уборка и коммит

```bash
docker compose -f docker-compose.stage.yml down   # БЕЗ -v: stage-база пусть живёт
cd ~/Documents/shortlink
git add docker-compose.stage.yml scripts/smoke.sh .github/workflows/ci.yml lessons/notes.md
git commit -m "ci: image build with SHA tag; stage env; smoke test; rollback notes"
git push
```

## Критерии готовности

- [ ] В Actions две джобы (check + build), обе зелёные
- [ ] `docker-compose.stage.yml` поднимает 3 сервиса, все healthy
- [ ] Миграции применены на stage-базу отдельной командой
- [ ] `./scripts/smoke.sh http://localhost:4000` → SMOKE OK
- [ ] Откат отработан (stop/up + smoke OK), заметка в notes.md
- [ ] Всё закоммичено и запушено

## Способ проверки (прислать в чат)

Вывод: статус двух джоб в Actions, `docker compose -f docker-compose.stage.yml ps`,
вывод smoke.sh, `git log --oneline -1`.

## Вопросы для самопроверки

1. Почему тег SHA лучше latest для отката? Что не так с latest?
2. Чем отличаются два compose-проекта по изоляции (сеть, порты, volume)?
3. Почему миграции — отдельный шаг, а не при старте приложения?
   (Подсказка: две реплики недели 4.)
4. Почему smoke-тест — не замена полным тестам, а дополнение?
5. Объясни, почему откат образа ≠ откат базы. Какое правило миграций
   делает откат образа безопасным?
