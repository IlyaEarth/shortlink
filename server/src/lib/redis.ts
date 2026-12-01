import { createClient } from 'redis';

const url = process.env.REDIS_URL ?? 'redis://localhost:6379';

export const redis = createClient({ url });

redis.on('error', (err) => {
  console.error('redis error:', err.message);
});

export async function connectRedis(): Promise<void> {
  if (!redis.isOpen) {
    await redis.connect();
  }
}
