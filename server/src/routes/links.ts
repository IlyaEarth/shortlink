import { Router } from 'express';
import { createLinkSchema } from '../schemas/link.js';
import { createLink, deactivateLink, getLinkById } from '../services/links.js';
import { ApiError } from '../lib/errors.js';

export const linksRouter = Router();

linksRouter.post('/', async (req, res) => {
  const parsed = createLinkSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new ApiError(
      400,
      'validation_failed',
      parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; '),
    );
  }

  const link = await createLink(parsed.data);
  res.status(201).json(link);
});

linksRouter.get('/:id', async (req, res) => {
  const link = await getLinkById(req.params.id);
  if (!link) {
    throw new ApiError(404, 'not_found', 'link not found');
  }
  res.json(link);
});

linksRouter.patch('/:id', async (req, res) => {
  const wasActive = await deactivateLink(req.params.id);
  if (!wasActive) {
    // либо нет такой ссылки, либо уже неактивна — для PATCH это одно и то же
    throw new ApiError(404, 'not_found_or_inactive', 'link not found or inactive');
  }
  res.json({ id: req.params.id, isActive: false });
});
