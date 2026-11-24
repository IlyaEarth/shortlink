import 'dotenv/config';
import express from 'express';
import { prisma } from './lib/prisma.js';

const app = express();
const port = process.env.PORT ?? 3000;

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

app.listen(port, () => {
  console.log(`listening on ${port}`);
});