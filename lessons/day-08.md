# День 8. Redis: cache-aside, TTL, инвалидация

Статус: закрыт (коммит `76da179`, проверено: 8/8 тестов, ключ в кэше
после редиректа TTL 900, после PATCH ключ стёрт)

Время: 2–2.5 часа.

Цель: редиректы читают горячие коды из Redis (память, мкс), а не из
PostgreSQL. Схема cache-aside: сначала кэш → промах = БД + запись в кэш.
TTL согласован со сроком жизни ссылки. Деактивация стирает кэш.

## Теория (кратко, подробно в `theory/day-08.md`)

**Cache-aside.** Читаем так: есть ли ключ в Redis? hit — ответили мгновенно;
miss — пошли в БД, ответили и ПОЛОЖИЛИ в кэш (следующий запрос — hit).
Писать в кэш при чтении — «наполнение сбоку», отсюда название.

**TTL против expiresAt.** Кэш не должен отдавать ссылку, которая уже
истекла. Поэтому TTL ключа = время до expiresAt (с потолком, например
15 минут для ссылок без срока). Истёкшие из БД мы в кэш просто не кладём
или кладём с маленьким TTL — дешевле промахиваться, чем хранить мусор.

**Инвалидация при деактивации.** PATCH меняет факт в БД — кэш, помнящий
старое, стал ложью. Стратегия «write-through инвалидации»: после успешного
UPDATE стираем ключ. Следующий редирект промахнётся и прочитает свежее.

**Гонка (ограничение, не решаем сегодня).** Между «кэш наполняется по
miss» и «PATCH стирает ключ» есть зазор: наполнение может положить
устаревшее ПОСЛЕ стирания. Наши гарантии честные: окно = доли секунды,
закрывается TTL. Полное решение (блокировки, версии) — за рамками дня.

**Redis в compose — без volume.** Кэш одноразовый: упал Redis = промахи
идут в БД, кэш наполняется заново. Персистентность не нужна.

## Что сделано за тебя (проверено 2026-11-30)

- Установлен `redis@^6` (клиент) в `server/`. Проверено на живом
  контейнере: `set` с `EX`, `get`, `del`, `ttl` — API работает как в уроке.

## Задание

### 1. Redis в compose

Допиши в корневой `docker-compose.yml` сервис (после postgres):

```yaml
  redis:
    image: redis:8-alpine
    ports:
      - "6379:6379"
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
```

И в `server/.env`: `REDIS_URL="redis://localhost:6379"`. Подними:
`docker compose up -d` — появятся postgres И redis.

### 2. Клиент Redis — `server/src/lib/redis.ts`

```bash
cat > src/lib/redis.ts <<'EOF'
import { createClient } from 'redis';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

export const redis = createClient({ url });

redis.on('error', (err) => {
  console.error('redis error:', err.message);
});

export async function connectRedis(): Promise<void> {
  if (!redis.isOpen) {
    await redis.connect();
  }
}
EOF
```

Singleton, как prisma: один клиент на процесс (он тоже держит пул
соединений внутри).

### 3. Подключение при старте

В `src/index.ts` внутри блока `if (process.env.NODE_ENV !== 'test')`,
ДО `app.listen`:

```ts
await connectRedis();
```

### 4. Cache-aside в редиректе — `server/src/services/links.ts`

Добавь импорты (`redis`, `connectRedis`, тип `Link` из generated-клиента)
и функцию:

```ts
const CACHE_PREFIX = 'link:';
const DEFAULT_TTL_SEC = 900; // 15 минут — потолок для ссылок без срока

function ttlFor(link: Link): number {
  if (!link.expiresAt) return DEFAULT_TTL_SEC;
  const seconds = Math.floor((link.expiresAt.getTime() - Date.now()) / 1000);
  return Math.min(Math.max(seconds, 1), DEFAULT_TTL_SEC);
}

export async function getLinkByCodeCached(code: string) {
  await connectRedis();
  const key = CACHE_PREFIX + code;

  const cached = await redis.get(key);
  if (cached) {
    return JSON.parse(cached) as Link; // hit
  }

  const link = await prisma.link.findUnique({ where: { code } });
  if (link) {
    await redis.set(key, JSON.stringify(link), { EX: ttlFor(link) });
  }
  return link; // miss: из БД, кэш пополнен
}
```

И замени в `src/routes/redirect.ts` вызов `getLinkByCode` на
`getLinkByCodeCached` (импорт обнови).

### 5. Инвалидация при деактивации

Сейчас `deactivateLink` в `src/services/links.ts` выглядит примерно так:

```ts
export async function deactivateLink(id: string) {
  const result = await prisma.link.updateMany({
    where: { id, isActive: true },
    data: { isActive: false },
  });
  return result.count > 0;
}
```

Проблема: кэш лежит по ключу `link:<code>`, а здесь есть только `id`.
Чтобы стереть кэш, нужен `code`. Задача — добыть его и стереть ключ.

Рекомендуемый путь (проще и меняет меньше кода), шаг за шагом:

1. **ДО** `updateMany` добавь запрос: `prisma.link.findUnique({ where: { id } })`.
   Результат сохрани в переменную (например, `link`).
2. Если `link` равен `null` — верни `false` (такой ссылки нет, update
   не нужен). Если `link.isActive` уже `false` — тоже верни `false`
   (PATCH дважды должен давать 404, как в дне 4).
3. Выполни `updateMany` как сейчас (или `update` по id — без разницы,
   запись точно существует после шага 2).
4. **ПОСЛЕ** успешного update: `await connectRedis();` затем
   `await redis.del(CACHE_PREFIX + link.code);`
5. Верни `true`.

`CACHE_PREFIX` уже объявлен выше в файле (шаг 4) — используй его, не
дублируй строку `'link:'`.

Порядок «сначала БД, потом кэш» — не случаен (теория, часть 4): инвалидация
до записи оставила бы зазор, в который кэш наполнился бы старым.

### 6. Тесты: Redis-контейнер в Testcontainers

В `tests/links.api.test.ts` в `beforeAll` (ДО динамического импорта app,
рядом с DATABASE_URL).

Сначала — ОБЪЯВЛЕНИЕ переменной вверху файла, рядом с остальными
(`container` объявлена так же):

```ts
let redisContainer: StartedTestContainer;
```

Импорты в шапку файла:

```ts
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
```

Потом внутри `beforeAll` (перед `await import('../src/index.js')`!):

```ts
redisContainer = await new GenericContainer('redis:8-alpine')
  .withExposedPorts(6379)
  .start();
process.env.REDIS_URL = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
```

Почему объявление отдельно, а присваивание в `beforeAll`: `afterAll`
тоже должен видеть переменную, чтобы остановить контейнер. Локальный
`const` внутри `beforeAll` до `afterAll` не доживёт.

В `afterAll` ДО остановки postgres-контейнера добавь:

```ts
const { redis } = await import('../src/lib/redis.js');
if (redis.isOpen) await redis.disconnect();
await redisContainer.stop();
```

(Порядок: сначала disconnect клиента, потом stop контейнера — наоборот
получил бы сетевую ошибку на закрытии соединения.)

Существующий тест «после деактивации (410)» теперь реально проверяет
инвалидацию: если кэш не стирать, этот тест упадёт (кэш отдаст живую
ссылку). Усиль его: добавь ДО patch один `GET /${code}` с expect(302) —
сначала наполни кэш, потом деактивируй.

### 7. Проверка вручную

```bash
npm run typecheck
docker compose up -d
npm run dev
```

```bash
# первый редирект — miss (в логе ничего, но смотрим redis)
CODE=$(curl -s -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://redis.example.com"}' | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/$CODE

# загляни в кэш — ключ лежит, TTL тикает
docker exec $(docker compose ps -q redis) redis-cli GET link:$CODE
docker exec $(docker compose ps -q redis) redis-cli TTL link:$CODE

# второй редирект — hit. Отследить можно по времени (не видно) — доверимся тесту

# деактивация стирает ключ:
# один POST → из ответа берём И code, И id (приём из day 7)
RESP=$(curl -s -X POST localhost:3000/api/links -H 'Content-Type: application/json' \
  -d '{"targetUrl":"https://redis.example.com/to-delete"}')
CODE=$(echo $RESP | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])')
ID=$(echo $RESP | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')

curl -s -o /dev/null localhost:3000/$CODE     # редирект — кэш наполнился
docker exec $(docker compose ps -q redis) redis-cli GET link:$CODE   # ключ есть

curl -i -X PATCH localhost:3000/api/links/$ID                       # деактивируем
docker exec $(docker compose ps -q redis) redis-cli GET link:$CODE   # ожидаю: (nil)
```

### 8. Коммит и push

```bash
cd ~/Documents/shortlink
git add .
git status   # нет .env, нет generated/
git commit -m "feat: redis cache-aside for redirects, TTL, invalidation"
git push
```

## Критерии готовности

- [ ] `docker compose ps` — postgres И redis, оба Up
- [ ] После первого редиректа ключ `link:<code>` лежит в Redis с TTL > 0
- [ ] После PATCH ключ стёрт (redis-cli GET → nil)
- [ ] Существующий тест «после деактивации» усилен первым GET и зелёный
- [ ] `npm test` полностью зелёный (Redis-контейнер в Testcontainers)
- [ ] `npm run typecheck` чистый, коммит запушен

## Способ проверки (прислать в чат)

Вывод: `redis-cli GET` + `TTL` после первого редиректа, `GET` после
PATCH (nil), сводка `npm test`, `git log --oneline -1`.

## Вопросы для самопроверки

1. Нарисуй путь запроса при cache hit и при miss. Где именно экономится
   работа PostgreSQL?
2. Почему TTL ключа должен зависеть от expiresAt? Что случится, если
   поставить TTL «на всякий случай побольше»?
3. Что будет, если Redis упадёт, а приложение продолжит работать?
   (Ответ — день 9, но сформулируй догадку сейчас.)
4. Почему кэш при deactivation стираем, а при создании (createLink)
   не пишем? (Подсказка: cache-aside пишет при чтении.)
5. Объясни гонку «наполнение против деактивации». Какой у неё размер
   окна и что его закрывает в нашем простом решении?

## Ограничения, которые мы приняли (честный список)

- Гонка наполнения/деактивации закрыта только TTL (доли секунды
  устаревших данных возможны).
- Redis — единая точка отказа для кэша (падение = деградация на прямую
  БД, не 500) — обработка в дне 9.
- Нет negative caching (404 не кэшируем) — умышленно, не даём
  переполнить кэш мусором.
- Один инстанс Redis, без кластера — для учебного масштаба достаточно.
