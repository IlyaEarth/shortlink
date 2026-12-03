import 'dotenv/config';
import express from 'express';
import { prisma } from './lib/prisma.js';
import { linksRouter } from './routes/links.js';
import { redirectRouter } from './routes/redirect.js';
import { errorBody } from './lib/errors.js';
import { errorHandler } from './middleware/error-handler.js';
import { connectRedis } from './lib/redis.js';
import { pinoHttp } from 'pino-http';
import {logger} from './lib/logger.js'

const app = express();
app.disable('x-powered-by');

// HTTP-логи — первым middleware, до роутов, иначе не увидит запросы
if (process.env.NODE_ENV !== 'test') {
  app.use(pinoHttp({ logger }));
}

app.use(express.json());

app.get('/health/live', (_req, res) => {
  res.json({ status: 'ok' });
});


app.get('/health/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
}); 

app.use('/api/links', linksRouter);

app.use(redirectRouter);

app.use((_req, res) => {
  res.status(404).json(errorBody('not_found', 'route not found'));
});

app.use(errorHandler);

export { app };

if (process.env.NODE_ENV !== 'test') {
  const port = process.env.PORT ?? 3000;

  await connectRedis();

  const server = app.listen(port, () => {
    console.log(`listening on ${port}`);
  });

  async function shutdown(signal: string) {
    console.log(`${signal} received, shutting down gracefully`);

    // 1. перестаём принимать новые соединения,
    //    дожидаемся текущих запросов
    server.close(async () => {
      // 2. закрываем пулы соединений
      await prisma.$disconnect();
      const { redis } = await import('./lib/redis.js');
      if (redis.isOpen) await redis.disconnect();
      console.log('shutdown complete');
      process.exit(0);
    });

    // 3. страховка: если за 8 секунд не закрылись — выходим сами,
    //    не дожидаясь SIGKILL от Docker (10s)
    setTimeout(() => {
      console.error('forced shutdown after timeout');
      process.exit(1);
    }, 8000);
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
