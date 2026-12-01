# Prisma: ORM, миграции, driver adapters (v7)

Разбор: что такое ORM → как устроен Prisma 7 → где подвох. Опыт:
LinkShortener, дни 2–6 (инциденты реальны).

## Что такое ORM и зачем

ORM (Object-Relational Mapping) — прослойка между кодом и SQL.
Вместо ручного `INSERT INTO "Link" (...) VALUES (...)` пишешь
`prisma.link.create({ data: {...} })` — на TypeScript, с автодополнением
и проверкой типов.

```
без ORM:                          с ORM:
твой код                          твой код
   │                                │
   ▼                                ▼
ручной SQL (текст, опечатки       prisma.link.create()
не ловятся до запуска)               │
   │                                ▼
   ▼                              Prisma Client
pg драйвер ──► Postgres             │
                                    ▼
                                 pg драйвер ──► Postgres
```

Что даёт: типобезопасность (поля модели = поля TypeScript-объекта),
композиция запросов, миграции из одного источника правды (schema.prisma),
защита от SQL-инъекций (параметры, не конкатенация строк).

Что забирает: прямая работа с SQL сложнее, нестандартные запросы
приходится писать через `queryRaw`, производительность на сложных
запросах может уступать руками написанному SQL.

## Prisma 7: архитектура (и чем отличается от v6)

Prisma 7 — переломная версия: **Rust-движок убран**, клиент стал
чисто TypeScript'овым и требует **driver adapter**:

```
Prisma 6 и раньше:                Prisma 7 (наш случай):

твой код                          твой код
   │                                │
   ▼                                ▼
Prisma Client (TS)                Prisma Client (TS, Rust-free)
   │                                │
   ▼                                ▼
Query Engine (Rust-бинарь)   →    driver adapter (@prisma/adapter-pg)
   │                                │
   ▼                                ▼
Postgres                          pg (node-postgres драйвер)
                                      │
                                      ▼
                                   Postgres
```

Следствия, с которыми мы жили:

1. **Adapter обязателен.** `new PrismaClient()` без него падает.
2. **Строка подключения — в коде** (в адаптер), а не в schema.prisma.
   `url` в datasource запрещён (P1012).
3. **Клиент генерируется** в папку (`src/generated/`) — это артефакт,
   в git не коммитим (наш инцидент!).
4. **CLI — отдельный пакет** `@prisma/prisma7` (в 8 plain `prisma`
   уже другая модель команд — инцидент «migrate dev is not available»).

## Три столпа: schema, client, migrations

### Schema — источник правды о структуре

```prisma
model Link {
  id        String    @id @default(cuid())
  code      String    @unique @db.VarChar(16)
  targetUrl String    @db.VarChar(2048)
  isActive  Boolean   @default(true)
  createdAt DateTime  @default(now())
  expiresAt DateTime?
}
```

Декларативно: не «создай таблицу», а «данные имеют такую форму».
Из неё генерируются: типы клиента, SQL миграций, документация.

### Client — типизированный доступ

```ts
await prisma.link.create({ data: { code, targetUrl } });
await prisma.link.findUnique({ where: { code } });
await prisma.link.updateMany({ where: { id, isActive: true }, data: {...} });
```

Каждый вызов проверяется типами на этапе компиляции: опечатка в поле —
красная строка в редакторе, а не ошибка Postgres в 3 ночи.

### Migrations — версионированная история изменений

```
prisma/migrations/
  20261124131121_init/
    migration.sql      ← сгенерированный SQL (читаем глазами!)
  migration_lock.toml
```

`migrate dev` — для разработки (генерирует SQL, применяет, shadow-проверка).
`migrate deploy` — для стендов/CI (только применяет существующие файлы).
`db push` — без истории, для прототипов. Подробный разбор в
theory/day-02.

## Подводные камни (проверено на себе)

### Камень 1. Плавающие версии CLI

npm-теги `latest`/`prev` сместились в день установки — и команды
перестали существовать. Пиним `@prisma/prisma7@7` явно, ставим по
lock-файлу (`npm ci`). Универсальный камень, не только про Prisma.

### Камень 2. Generated-клиент в git

Сгенерированный код — артефакт. Любой (включая CI) получает его через
`prisma7 generate`. В git он приносит только шум диффов. Заодно: скаффолд
Prisma принёс свой `.gitignore` с неверным путём — после генераторов
всегда `git status` (knowledge/git).

### Камень 3. Singleton клиента

PrismaClient держит пул соединений. Создавать «на запрос» — плодить пулы,
упираться в max_connections. Один клиент на процесс, модуль
`lib/prisma.ts`. Подробности: knowledge/postgres/indexes-and-pools.md.

### Камень 4. P2002 и другие коды ошибок

Prisma переводит ошибки Postgres в типизированные коды:

| Код | Значение | Наше применение |
|---|---|---|
| P2002 | unique constraint | коллизия кода → retry (день 3) |
| P2025 | запись не найдена | update по несуществующему id |
| P1001 | не достучались | проверить URL/сеть (день 2) |
| P1010 | доступ запрещён | креды (день 2) |

Проверка: `e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'`.

### Камень 5. Ожидаемое vs дефект в Prisma-вызовах

`update` по несуществующему id бросает исключение P2025 — а для PATCH
мы хотели аккуратный 404. Решение: `updateMany` + `count` (день 4) —
не бросает, возвращает сколько обновил. Мелкий приём, частый в API.

### Камень 6. N+1 — классическая болезнь ORM

```ts
// ПЛОХО: 1 запрос за ссылками + N запросов за авторами
const links = await prisma.link.findMany();
for (const l of links) {
  l.owner = await prisma.user.findUnique({ where: { id: l.ownerId } });
}
// 1 + N запросов. С N=100 — сто один запрос.

// ХОРОШО: один запрос с включением связи
const links = await prisma.link.findMany({ include: { owner: true } });
```

У нас пока нет связей, приём на вырост: вижу цикл с await внутри —
спрашиваю «а нельзя include?».

### Камень 7. Миграции против существующих данных

Схема меняется легко (`String?` → `String`), а данные — нет: null в
обязательной колонке не пройдёт. Паттерн: три миграции —
(1) добавить новую колонку, (2) бэкфилл данными, (3) сделать обязательной
и убрать старую. Одна «простая» миграция взрослых проектов ломает деплой.

## Связь с проектом: файловая карта

```
prisma/schema.prisma        модель Link (источник правды)
prisma/migrations/          история (init)
src/generated/prisma/       клиент (артефакт, в git нет)
src/lib/prisma.ts           singleton + adapter (env-строка здесь)
prisma7.config.ts           конфиг CLI (миграции, datasource url из env)
```

## Правило на вырост

ORM — это соглашение: schema — правда, клиент — типизированный доступ,
миграции — история правды. Пока троица в силе — Prisma работает на тебя.
Нарушишь одно (generated в git, клиент на запрос, миграции руками в psql)
— получишь классический техдолг ORM-проектов.
