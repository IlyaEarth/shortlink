import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';
import { generateCode } from '../lib/code.js';
import type { CreateLinkInput } from '../schemas/link.js';

const MAX_ATTEMPTS = 5;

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
  const result = await prisma.link.updateMany({
    where: { id, isActive: true },
    data: { isActive: false },
  });
  return result.count > 0;
}
