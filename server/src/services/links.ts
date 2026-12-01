import { Link, Prisma } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';
import { generateCode } from '../lib/code.js';
import type { CreateLinkInput } from '../schemas/link.js';
import { connectRedis, redis } from '../lib/redis.js';

const MAX_ATTEMPTS = 5;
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

export async function createLink(input: CreateLinkInput) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.link.create({
        data: {
          code: generateCode(),
          targetUrl: input.targetUrl,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        },
      });
    } catch (e) {
      const isCollision =
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
      if (!isCollision || attempt === MAX_ATTEMPTS) throw e;
      // коллизия кода — пробуем следующий
    }
  }
}

export async function getLinkByCode(code: string) {
  return prisma.link.findUnique({ where: { code } });
}

export async function getLinkById(id: string) {
  return prisma.link.findUnique({ where: { id } });
}

export async function deactivateLink(id: string) {
  // updateMany + where isActive: true → возвращает count,
  // который скажет, была ли ссылка уже неактивна

  const link = await prisma.link.findUnique({ where: { id } });

  if (!link || !link.isActive) {
    return false;
  }

  await prisma.link.updateMany({
    where: { id, isActive: true },
    data: { isActive: false },
  });

  await connectRedis(); 

  await redis.del(CACHE_PREFIX + link.code);

  return true;
}
