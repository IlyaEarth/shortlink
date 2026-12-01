import { createClient } from 'redis';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

export const redis = createClient({
  url,
  socket: {
    connectTimeout: 500,      // ms: не ждём установки соединения дольше
    timeout: 300,             // ms: не ждём ответа на команду дольше
    reconnectStrategy: false, // не долбиться в мёртвый Redis: быстрый
                              // отказ → деградация на БД. При живом
                              // Redis connectRedis() переподключит
  },
});

redis.on('error', () => {
  // ошибки соединения ловятся в месте использования (деградация)
});

export async function connectRedis(): Promise<void> {
  if (!redis.isOpen) {
    await redis.connect();
  }
}