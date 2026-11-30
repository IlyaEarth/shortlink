# День 6. Тесты: unit + интеграционные с Testcontainers

Статус: закрыт (коммит `ee8ac19`, 8/8 тестов зелёные; тесты написаны
учеником самостоятельно после двух итераций ревью)

Время: 2.5 часа.

Цель: автоматические тесты основного сценария. Unit-тесты — быстрые,
без БД. Интеграционные — настоящий HTTP против настоящего PostgreSQL
в Docker (Testcontainers). После этого `npm test` защищает поведение,
которое мы проверяли руками.

## Что уже сделано за тебя (проверено 2026-11-28)

В `server/` установлены и настроены: jest, @swc/jest (транспилятор —
ts-jest не поддерживает TS 7), supertest, testcontainers,
@testcontainers/postgresql. Файл `jest.config.js` создан, каталог
`tests/` есть. Smoke-тест `tests/smoke.test.ts` — зелёный, удалить можно.

Тесты запускаются: `npx jest` (или `npx jest tests/имя` для одного файла).

## Теория

**Зачем тесты.** Руками мы проверяли сценарий один раз. Тест — та же
проверка, записанная кодом: запускается за секунды, не забывает, ловит
регрессии при любом рефакторинге. «Работает» без тестов = «работало вчера».

**Пирамида.** Много быстрых unit (логика без ввода-вывода), меньше
интеграционных (HTTP + реальная БД), почти нет e2e. Мы делаем нижние
два уровня — для сервиса этого достаточно.

**Unit: что тестируем.** Генератор кода (длина, алфавит, непредсказуемость
как факт отсутствия паттерна) и zod-схему (валидные/невалидные входы).
Быстро, детерминированно, без Docker.

**Интеграционные: Testcontainers.** Тест поднимает ЧИСТЫЙ postgres:17-alpine
в Docker, применяет миграции, гоняет HTTP-запросы через supertest,
останавливает контейнер. Тест изолирован: не трогает твою dev-базу,
не зависит от её состояния. Цена — медленнее (контейнер стартует
секунд 5–15), поэтому их мало и они покрывают главный сценарий.

**supertest.** Запускает наше Express-приложение на случайном порту
и даёт удобный API: `.post('/api/links').send({...}).expect(201)`.
Приложение экспортируем из `src/index.ts` отдельно от `app.listen` —
иначе тест импортирует файл и сервер навсегда занимает порт.

## Задание

### 1. Подготовка index.ts для тестов

Сейчас `app.listen` выполняется при импорте. Раздели: экспортируй app.

В `server/src/index.ts`:

```ts
// весь код создания app, routes, middleware — без изменений,
// но в конце вместо прямого listen:

export { app };

if (process.env.NODE_ENV !== 'test') {
  const port = process.env.PORT ?? 3000;
  app.listen(port, () => {
    console.log(`listening on ${port}`);
  });
}
```

Проверь: `npm run dev` работает как раньше.

### 2. Unit: генератор кода — `server/tests/code.test.ts`

```bash
cat > tests/code.test.ts <<'EOF'
import { generateCode } from '../src/lib/code.js';

const ALPHABET = /^[a-zA-Z0-9]{8}$/;

describe('generateCode', () => {
  it('возвращает 8 символов из алфавита', () => {
    for (let i = 0; i < 100; i++) {
      expect(generateCode()).toMatch(ALPHABET);
    }
  });

  it('не повторяется сразу (1000 кодов — все разные)', () => {
    const codes = new Set(Array.from({ length: 1000 }, () => generateCode()));
    expect(codes.size).toBe(1000);
  });
});
EOF
```

### 3. Unit: zod-схема — `server/tests/schema.test.ts`

Напиши сам по образцу: валидный https, валидный http, ftp → ошибка,
строка без протокола → ошибка, url > 2048 → ошибка, expiresAt валидная
ISO → ок, expiresAt мусор → ошибка, expiresAt отсутствует → ок.
Минимум 7 тестов. Подсказка: `createLinkSchema.safeParse(...).success`.

### 4. Интеграционные: Testcontainers — `server/tests/links.api.test.ts`

Скелет (допиши тесты по критериям ниже):

```ts
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import request from 'supertest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execSync } from 'node:child_process';
import type { Express } from 'express';

jest.setTimeout(120_000);

let app: Express;
let container: StartedPostgreSqlContainer;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  // ВАЖНО: env-переменная ставится ДО импорта приложения —
  // singleton prisma в src/lib/prisma.ts читает её в момент импорта.
  process.env.DATABASE_URL = container.getConnectionUri();
  execSync('npx prisma7 migrate deploy', { env: { ...process.env } });
  const mod = await import('../src/index.js'); // динамический импорт — после env
  app = mod.app;
});

afterAll(async () => {
  const { prisma } = await import('../src/lib/prisma.js');
  await prisma.$disconnect(); // иначе Jest висит: пул соединений открыт
  await container.stop();
});

describe('POST /api/links', () => {
  it('создаёт ссылку и отвечает 201', async () => {
    const res = await request(app)
      .post('/api/links')
      .send({ targetUrl: 'https://example.com' })
      .expect(201);
    expect(res.body.code).toMatch(/^[a-zA-Z0-9]{8}$/);
    expect(res.body.targetUrl).toBe('https://example.com');
  });

  it('отклоняет невалидный URL (400)', async () => {
    await request(app)
      .post('/api/links')
      .send({ targetUrl: 'ftp://example.com' })
      .expect(400);
  });
});
```

Допиши сам минимум ещё 4 теста (заметь: первая версия скелета содержала
баг — приложение получало dev-базу вместо контейнера, потому что импорт
шёл раньше установки DATABASE_URL; исправленный вариант выше, подробности
в `theory/day-06.md` раздел «Как тесты врут»):

- редирект: `GET /:code` → 302 с `Location: цель`;
- несуществующий код → 404 в едином формате;
- деактивация: `PATCH /:id` → потом `GET /:code` → 410;
- истёкшая ссылка → 410 (создай с `expiresAt` в прошлом).

### 5. Прогон и критерии

```bash
npm run typecheck
npx jest                 # все suites зелёные
npx jest tests/code      # только unit генератора
```

Добавь скрипт в package.json: `npm pkg set scripts.test="jest"`.

### 6. Коммит и push

```bash
cd ~/Documents/shortlink
git add .
git status   # нет .env, нет generated/, нет dev.log
git commit -m "test: unit + integration tests with testcontainers"
git push
```

## Критерии готовности

- [ ] `npm test` зелёный целиком (unit + integration)
- [ ] Unit: генератор (2 теста) + схема (≥7 тестов)
- [ ] Integration: создание, редирект 302, 404, 410 после деактивации,
      410 после истечения
- [ ] `npm run dev` по-прежнему работает (listen не сломан)
- [ ] Коммит запушен

## Способ проверки (прислать в чат)

Вывод последнего прогона `npm test` (сводка passed/failed).

## Вопросы для самопроверки

1. Почему интеграционные тесты медленнее unit и почему их всё равно пишут?
2. Что даёт Testcontainers перед «тестовой базой на твоём postgres»?
   (подсказка: изоляция, чистота, CI)
3. Почему app нельзя оставить с `app.listen` на верхнем уровне файла?
4. Почему тест «1000 кодов — все разные» — не строгое доказательство
   отсутствия коллизий, но всё равно полезен?
5. Чем `jest.setTimeout(120_000)` в интеграционном файле отличается от
   глобального таймаута и зачем он нужен именно там?
