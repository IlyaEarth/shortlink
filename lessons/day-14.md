# День 14. Две реплики Express за Nginx

Статус: закрыт (2026-12-03: 5 сервисов Up, SMOKE OK через :8080,
распределение 5/5 по репликам, убийство app1 → 5/5 запросов 200;
инцидент: pino-http стоял после роутеров — перенесён в начало стека)

Время: 2.5 часа.

Цель: два экземпляра приложения работают за Nginx, который балансирует
запросы между ними. Проверяем распределение, таймауты и что будет,
когда одна реплика падает.

## Теория (кратко, подробно в `theory/day-14.md`)

**Зачем реплики.** Один процесс = одно ядро CPU и единая точка отказа.
Две реплики = два ядра работают параллельно и падение одной не роняет
сервис. Nginx — точка входа: принимает запросы и распределяет между
репликами (round-robin по умолчанию).

**Nginx — reverse proxy + балансировщик.** Reverse proxy: клиент
говорит с Nginx, Nginx — с репликами (клиент не знает о них).
Балансировщик: выбирает, какой реплике отдать запрос. Health checks:
Nginx сам выкидывает из ротации реплику, которая не отвечает
(`max_fails`/`fail_timeout`).

**Без состояния = можно реплицировать.** Наш сервис не хранит состояния
в памяти процесса (кэш — в Redis, правда — в Postgres). Поэтому любая
реплика может ответить на любой запрос. Это и есть горизонтальное
масштабирование.

**Заголовки от прокси.** Nginx добавляет `X-Forwarded-For` (реальный IP
клиента) и `X-Forwarded-Proto`. Приложение за прокси должно им доверять
только от СВОЕГО прокси — иначе клиент подделает.

## Задание

### 1. Nginx-конфиг — `nginx/nginx.conf`

```bash
mkdir -p nginx
cat > nginx/nginx.conf <<'EOF'
upstream app {
    least_conn;
    server app1:3000 max_fails=3 fail_timeout=10s;
    server app2:3000 max_fails=3 fail_timeout=10s;
}

server {
    listen 80;

    location / {
        proxy_pass http://app;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 2s;
        proxy_read_timeout 5s;
    }
}
EOF
```

Разбор: `upstream` — пул реплик; `least_conn` — отдавать той, у которой
меньше активных соединений (справедливее round-robin при разной
длительности запросов); `max_fails=3 fail_timeout=10s` — после 3
ошибок за 10 секунд реплика выводится из ротации; таймауты: 2s на
подключение к реплике, 5s на ответ.

### 2. Compose с двумя репликами — `docker-compose.lb.yml`

```yaml
name: shortlink-lb

services:
  app1:
    image: linkshortener:latest
    environment:
      DATABASE_URL: postgresql://lbuser:lbdev123@postgres:5432/shortlink_lb
      REDIS_URL: redis://redis:6379
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

  app2:
    image: linkshortener:latest
    environment:
      DATABASE_URL: postgresql://lbuser:lbdev123@postgres:5432/shortlink_lb
      REDIS_URL: redis://redis:6379
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

  nginx:
    image: nginx:alpine
    ports:
      - "8080:80"
    volumes:
      # монтируем как conf.d/default.conf, а НЕ как nginx.conf:
      # директива upstream разрешена только внутри блока http,
      # а главный nginx.conf образа уже содержит http{} и включает conf.d/
      - ./nginx/nginx.conf:/etc/nginx/conf.d/default.conf:ro
    depends_on:
      - app1
      - app2

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: lbuser
      POSTGRES_PASSWORD: lbdev123
      POSTGRES_DB: shortlink_lb
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U $$POSTGRES_USER -d $$POSTGRES_DB']
      interval: 5s
      timeout: 3s
      retries: 5
    volumes:
      - lb_pgdata:/var/lib/postgresql/data

  redis:
    image: redis:8-alpine
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']

volumes:
  lb_pgdata:
```

Три compose-проекта теперь: dev (твоя работа), stage (деплой), lb
(балансировка). Все изолированы.

### 3. Поднять и применить миграции

```bash
cd ~/Documents/shortlink
cd server && docker build -t linkshortener:latest . && cd ..
docker compose -f docker-compose.lb.yml up -d

# миграции (та же команда, что на stage, но сеть и креды lb)
docker run --rm --network shortlink-lb_default \
  -e DATABASE_URL="postgresql://lbuser:lbdev123@postgres:5432/shortlink_lb" \
  -v "$PWD/server/prisma:/app/prisma" \
  -v "/tmp/prisma7-stage.config.ts:/app/prisma7.config.ts" \
  -w /app node:26-alpine \
  sh -c "npm install --no-save --silent @prisma/prisma7@7 > /dev/null 2>&1 && npx prisma7 migrate deploy"
```

### 4. Smoke-тест через Nginx

```bash
./scripts/smoke.sh http://localhost:8080
```

Ожидаю SMOKE OK — теперь запросы идут через Nginx к одной из реплик.

### 5. Проверка распределения

Nginx по умолчанию не говорит, какая реплика ответила. Добавим
наблюдаемость: посмотрим логи обеих реплик после серии запросов.

```bash
for i in $(seq 1 10); do curl -s -o /dev/null localhost:8080/health/live; done
echo "--- app1:"; docker logs shortlink-lb-app1-1 2>&1 | grep -c '"msg":"request completed"' || true
echo "--- app2:"; docker logs shortlink-lb-app2-1 2>&1 | grep -c '"msg":"request completed"' || true
```

Ожидаю: обе реплики обработали запросы (распределение работает).
Если pino-http не пишет "request completed" — посмотри формат лога
(`docker logs ... | head -3`) и поправь grep.

### 6. Эксперимент: убиваем одну реплику

```bash
docker stop shortlink-lb-app1-1
for i in $(seq 1 5); do curl -s -o /dev/null -w '%{http_code}\n' localhost:8080/health/live; done
docker start shortlink-lb-app1-1
```

Ожидаю: все 5 запросов — 200 (Nginx вывел мёртвую реплику из ротации
после max_fails). Первый запрос может быть медленнее (таймаут
подключения к мёртвой реплике 2s, потом retry на живую).

Запиши в `lessons/notes.md`: «день 14 — убийство реплики: 5/5 запросов
200, Nginx переключил на живую за ~N секунд».

### 7. Коммит и push

```bash
cd ~/Documents/shortlink
git add nginx/ docker-compose.lb.yml lessons/notes.md
git commit -m "feat: two replicas behind nginx, health-based balancing"
git push
```

## Критерии готовности

- [ ] `docker compose -f docker-compose.lb.yml ps` — 5 сервисов Up
- [ ] smoke через :8080 — SMOKE OK
- [ ] Обе реплики обрабатывают запросы (логи показывают)
- [ ] Убийство app1: запросы продолжают идти (200), после start — снова обе
- [ ] Заметка в notes.md про эксперимент
- [ ] Коммит запушен

## Способ проверки (прислать в чат)

Вывод: `docker compose -f docker-compose.lb.yml ps`, счётчики запросов
по репликам, результат эксперимента с убийством (5 кодов), smoke OK.

## Вопросы для самопроверки

1. Почему сервис без состояния (stateless) можно реплицировать, а с
   состоянием в памяти — нельзя? Что у нас вынесено наружу?
2. Чем `least_conn` отличается от round-robin и когда он лучше?
3. Что делает Nginx с репликой после `max_fails` ошибок? Когда она
   вернётся в ротацию?
4. Зачем `X-Forwarded-For` и почему приложению нельзя доверять этому
   заголовку от любого клиента?
5. Почему healthcheck'и в compose (condition: service_healthy) важнее
   именно при нескольких репликах?
