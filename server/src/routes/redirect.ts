import { Router } from 'express';
import { getLinkByCode } from '../services/links.js';

export const redirectRouter = Router();

redirectRouter.get('/:code', async (req, res) => {
  const link = await getLinkByCode(req.params.code);

  if (!link) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  
  if (!link.isActive || (link.expiresAt && link.expiresAt < new Date())) {
    res.status(410).json({ error: 'gone' });
    return;
  }

  res.set('Cache-Control', 'no-store');
  // 302, не 301: браузер не должен запоминать цель
  res.redirect(302, link.targetUrl);
});