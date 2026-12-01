import { Router } from 'express';
import { getLinkByCodeCached } from '../services/links.js';
import { ApiError } from '../lib/errors.js';

export const redirectRouter = Router();

redirectRouter.get('/:code', async (req, res) => {
  const link = await getLinkByCodeCached(req.params.code);

  if (!link) {
    throw new ApiError(404, 'not_found', 'link not found');
  }
  if (!link.isActive || (link.expiresAt && link.expiresAt < new Date())) {
    throw new ApiError(410, 'gone', 'link is inactive or expired');
  }

  res.set('Cache-Control', 'no-store');
  // 302, не 301: браузер не должен запоминать цель
  res.redirect(302, link.targetUrl);
});
