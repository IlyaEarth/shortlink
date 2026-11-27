import 'dotenv/config';
import express from 'express';
import { prisma } from './lib/prisma.js';
import { linksRouter } from './routes/links.js';
import { redirectRouter } from './routes/redirect.js';

const app = express();
app.use(express.json());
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

app.use('/api/links', linksRouter);

app.use(redirectRouter);

app.listen(port, () => {
  console.log(`listening on ${port}`);
});