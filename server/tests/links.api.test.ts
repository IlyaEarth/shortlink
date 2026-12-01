import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import request from 'supertest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execSync } from 'node:child_process';
import type { Express } from 'express';
import { GenericContainer, StartedTestContainer } from 'testcontainers';

jest.setTimeout(120_000);

let app: Express;
let container: StartedPostgreSqlContainer;
let redisContainer: StartedTestContainer;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  // ВАЖНО: env-переменная ставится ДО импорта приложения —
  // singleton prisma в src/lib/prisma.ts читает её в момент импорта.

  redisContainer = await new GenericContainer('redis:8-alpine')
    .withExposedPorts(6379)
    .start();

  process.env.REDIS_URL = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
  process.env.DATABASE_URL = container.getConnectionUri();
  // миграции на чистую тестовую БД

  execSync('npx prisma7 migrate deploy', {
    env: { ...process.env },
  });
  // динамический импорт — только сейчас, после установки DATABASE_URL
  const mod = await import('../src/index.js');
  app = mod.app;
});

afterAll(async () => {
  // закрываем пул приложения, иначе Jest висит с open handles
  const { prisma } = await import('../src/lib/prisma.js');
  await prisma.$disconnect();

  const { redis } = await import('../src/lib/redis.js');
  if (redis.isOpen) await redis.disconnect();
  await redisContainer.stop();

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

describe('GET /:code', () => {
  it('перенаправляет на цель (302 + Location)', async () => {
    const created = await request(app)
      .post('/api/links')
      .send({ targetUrl: 'https://redirect.example.com/page' })
      .expect(201);

    const res = await request(app)
      .get(`/${created.body.code}`)
      .expect(302);

    expect(res.headers.location).toBe('https://redirect.example.com/page');
  });

  it('несуществующий код (404)', async () => {
    const result = await request(app).get('/NOT_FOUND').expect(404);
    expect(result.body.error.code).toBe('not_found');
  });

  it('после деактивации (410)', async () => {
    const created = await request(app)
      .post('/api/links')
      .send({ targetUrl: 'https://redirect.example.com/page' })
      .expect(201);

    const {code, id} = created.body;

    await request(app).patch(`/api/links/${id}`).expect(200);
    await request(app).get(`/${code}`).expect(410);
  });

  it('истёкшая ссылка (410)', async () => {
    const created = await request(app)
      .post('/api/links')
      .send({ targetUrl: 'https://redirect.example.com/page', expiresAt: '2020-01-01T00:00:00Z' })
      .expect(201);

    await request(app).get(`/${created.body.code}`).expect(410);
  });
});

// ═══════════════════════════════════════════════════════════════
//  ПОДСКАЗКИ к оставшимся тестам (написать самому, код НЕ дан)
//
//  Словарь supertest (уже использован выше):
//    request(app).get('/путь')        — GET-запрос
//    request(app).patch('/путь')      — PATCH-запрос
//    .expect(404)                     — проверка статуса в цепочке
//    res.headers.location             — заголовок Location (мал. буквами)
//    res.body.code / res.body.id      — поля из JSON-ответа
//    res.body.error.code              — код нашего единого формата ошибок
// ═══════════════════════════════════════════════════════════════
//
// ─── Тест 1: редирект существующего кода (302) ───
// ПОДГОТОВКА: создай ссылку через POST (как в первом тесте),
//            забери code из res.body.
// ДЕЙСТВИЕ:   GET на `/${code}` — НЕ /api/links/..., а прямо корень,
//            так стучится браузер друга.
// ОЖИДАНИЕ:   .expect(302) и res.headers.location равен твоей целевой ссылке.
// ВОПРОС НА ПОНИМАНИЕ: почему путь именно /${code}, а не /api/links/${code}?
//   (ответ: редирект живёт на корневом уровне, /:code — последний роутер,
//    а /api/links/:id — это «инфо по id» — ДРУГОЙ endpoint с ДРУГИМ 404)
//
// ─── Тест 2: несуществующий код (404) ───
// ПОДГОТОВКА: не нужна — бери заведомо чужой код, строку из 8 символов.
// ДЕЙСТВИЕ:   GET на `/ЧУЖОЙ_КОД` (тоже корень!).
// ОЖИДАНИЕ:   .expect(404) И res.body.error.code === 'not_found' —
//            статус и формат — две половины одного контракта, проверяем обе.
//
// ─── Тест 3: после деактивации (410) ───
// ПОДГОТОВКА: создай ссылку, забери И code, И id из res.body.
// ДЕЙСТВИЕ 1: PATCH на `/api/links/${id}` — вот тут id, не code!
//            (PATCH ждёт id — помнишь разницу code/id из day 4?)
// ДЕЙСТВИЕ 2: GET на `/${code}`.
// ОЖИДАНИЕ:   .expect(410), error.code === 'gone'.
// СМЫСЛ: один тест исполняет конечный автомат:
//        АКТИВНА →(PATCH)→ НЕАКТИВНА →(GET)→ 410.
//
// ─── Тест 4: истёкшая ссылка (410) ───
// ПОДГОТОВКА: создай ссылку с expiresAt в ПРОШЛОМ, например '2020-01-01T00:00:00Z'
//            (дата в прошлом точно истекла — ждать ничего не надо,
//            проверка в редиректе «ленивая», см. theory/day-04).
// ДЕЙСТВИЕ:   GET на `/${code}` сразу после создания.
// ОЖИДАНИЕ:   .expect(410), error.code === 'gone'.
