import express from 'express';

const app = express();
const port = process.env.PORT ?? 3000;

app.get('/health/live', (_req, res) => {
  res.json({ status: 'ok' });
});

app.listen(port, () => {
  console.log(`listening on ${port}`);
});