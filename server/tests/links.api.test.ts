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
