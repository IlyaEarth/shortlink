# День 9. Устойчивость: падение Redis, таймауты, структурированные логи

Статус: выдано

Время: 2–2.5 часа.

Цель: Redis перестаёт быть единой точкой отказа. При его падении сервис
деградирует на прямую работу с БД, а не падает. На все операции кэша —
таймауты. Все события сервиса — в структурированных логах Pino.

## Теория (кратко, подробно в `theory/day-09.md`)

**Кэш — ускоритель, не критерий жизни.** Источник правды — PostgreSQL.
Правило: ошибка Redis = «притворимся, что кэша нет» и идём в БД. Клиент
не должен узнать о проблеме из 500-й ошибки.

**Быстрый отказ против зависания.** Без таймаута операция к Redis может
висеть секунды (ожидание ответа). Быстрый отказ за 300–500 мс +
деградация лучше, чем идеальный ответ через 10 секунд: пользователь уйдёт
раньше, а соединения скопятся.

**Структурированные логи.** `console.log` — строки для глаз. Pino —
JSON для машин: `{"level":30,"time":...,"msg":"link created","code":"abc"}`.
Такие логи можно фильтровать, агрегировать, искать по полям. Лог без
контекста (код, id, ошибка) — половинка пользы.

**Уровни логов.** debug — подробности для разработки, info — события
бизнеса (создана ссылка), warn — деградации (Redis упал, работаем без
кэша), error — ошибки, требующие внимания. В проде обычно info и выше,
в разработке — debug.

**Что логируем, что нет.** События: создание, деактивация, ошибки,
деградации. НЕ логируем: тело каждого запроса (шум), чужие пароли
(секреты в логах = секреты утекли).

## Что сделано за тебя (проверено 2026-12-01)

- Установлены `pino` и `pino-http` в `server/`. Проверено: JSON-лог
  с полями и уровнями работает.

## Задание

### 1. Таймауты и отказоустойчивость кэша — `src/lib/redis.ts`

Перепиши клиент:

```ts
import { createClient } from 'redis';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

export const redis = createClient({
  url,
  socket: {
    connectTimeout: 500,   // ms: не ждём установки соединения дольше
    timeout: 300,          // ms: не ждём ответа на команду дольше
  },
});

redis.on('error', () => {
  // ошибки соединения ловятся в месте использования (деградация)
});

export async function connectRedis(): Promise<void> {
  if (!redis.isOpen) {
    await redis.connect();
  }
}
```

В `src/services/links.ts` оберни ОБЕ операции кэша (get и set) так, чтобы
ошибка Redis НЕ прерывала запрос:

```ts
// схема, не копипаста:
let cached: string | null = null;
try {
  await connectRedis();
  cached = await redis.get(key);
} catch {
  // Redis недоступен — работаем без кэша
}
```

Для set — то же самое: try/catch, при ошибке просто пропускаем запись
(кэш не пополнится, следующий запрос опять пойдёт в БД — приемлемо).

И в `deactivateLink` — аналогично оберни `redis.del`: если Redis лежит,
деактивация в БД всё равно должна пройти.

### 2. Pino — `src/lib/logger.ts`

```bash
cat > src/lib/logger.ts <<'EOF'
import { pino } from 'pino';

export const logger = pino({
  name: 'linkshortener',
  level: process.env.LOG_LEVEL ?? 'info',
});
EOF
```

### 3. Логи в errorHandler — `src/middleware/error-handler.ts`

Замени `console.error(err)` на `logger.error({ err }, 'request failed')`.
Импорт — из `../lib/logger.js`.

### 4. HTTP-логи — `src/index.ts`

Внутри блока `if (process.env.NODE_ENV !== 'test')`, рядом с connectRedis
(но ДО него не критично):

```ts
import { pinoHttp } from 'pino-http';
import { logger } from './lib/logger.js';
// ...
app.use(pinoHttp({ logger }));
```

Это middleware: каждый запрос получит строку лога с методом, путём,
статусом и временем выполнения. А у ответа появится заголовок `x-request-id`.

### 5. Логи бизнес-событий

В `services/links.ts`:
- в `createLink`, после успешного создания:
  `logger.info({ code: link.code }, 'link created');`
- в `deactivateLink`, после успеха:
  `logger.info({ id, code: link.code }, 'link deactivated');`
- в месте деградации кэша (catch при get):
  `logger.warn('redis unavailable, bypassing cache');`

В `redirect.ts` логировать не нужно — pino-http уже логирует каждый
запрос.

### 6. Проверка деградации вручную (главный эксперимент дня)

```bash
npm run typecheck && npm run dev
```

```bash
# всё работает, кэш наполнен
CODE=$(curl -s -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://degrade.example.com"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
curl -s -o /dev/null localhost:3000/$CODE

# УБИВАЕМ Redis
docker compose stop redis

# редирект всё ещё работает? должен: 302 из БД
time curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/$CODE

# создаём ссылку — работает?
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/api/links \
  -H 'Content-Type: application/json' -d '{"targetUrl":"https://no-redis.example.com"}'

# в логах сервера ищем warn "redis unavailable"

# воскрешаем Redis
docker compose start redis
curl -s -o /dev/null localhost:3000/$CODE   # кэш снова работает
```

### 7. Тест деградации (опционально, но желательно)

В `tests/links.api.test.ts` добавь тест: останови `redisContainer`,
сделай редирект — ожидай 302 (не 500!), потом `redisContainer.start()`
(и дай клиенту переподключиться — может потребоваться пауза
`await new Promise(r => setTimeout(r, 500))`). Если не получится
с первого раза — пришли, разберём, но ручная проверка из шага 6
обязательна.

### 8. Коммит и push

```bash
cd ~/Documents/shortlink
git add .
git status
git commit -m "feat: graceful redis degradation, timeouts, pino logging"
git push
```

## Критерии готовности

- [ ] `docker compose stop redis` → редирект всё ещё 302 (из БД)
- [ ] создание ссылки работает при убитом Redis
- [ ] в логах есть warn о недоступности кэша
- [ ] каждый HTTP-запрос логируется одной JSON-строкой
- [ ] `npm test` зелёный, `npm run typecheck` чистый
- [ ] коммит запушен

## Способ проверки (прислать в чат)

Вывод: `time curl` при убитом Redis (код 302 + время), одна строка
лога HTTP-запроса, строка warn, сводка `npm test`.

## Вопросы для самопроверки

1. Почему ошибка кэша не должна приводить к 500? Какой принцип за этим
   стоит? (Подсказка: роли кэша и БД.)
2. Почему «быстрый отказ за 300 мс» лучше «ответа через 10 секунд»?
   Что происходит с соединениями при зависаниях?
3. Чем структурированный лог лучше console.log при разборе инцидента
   в 3 часа ночи?
4. Почему set в кэш тоже оборачиваем в try/catch, хотя он «просто
   дописывает»?
5. Какие уровни логов есть и почему деградация — warn, а не error?
