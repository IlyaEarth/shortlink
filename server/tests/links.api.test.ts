import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import request from 'supertest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { execSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { app } from '../src/index.js';

jest.setTimeout(120_000);

let container: StartedPostgreSqlContainer;
let prisma: PrismaClient;

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  const url = container.getConnectionUri();
  // миграции на чистую тестовую БД
  execSync('npx prisma7 migrate deploy', {
    env: { ...process.env, DATABASE_URL: url },
  });
  const adapter = new PrismaPg({ connectionString: url });
  prisma = new PrismaClient({ adapter });
});

afterAll(async () => {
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