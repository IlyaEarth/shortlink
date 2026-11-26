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
