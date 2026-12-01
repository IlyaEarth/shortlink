import { pino } from 'pino';

export const logger = pino({
  name: 'linkshortener',
  level: process.env.LOG_LEVEL ?? 'info',
});