import { Router } from 'express';
import { createLinkSchema } from '../schemas/link.js';
import { createLink, deactivateLink, getLinkById } from '../services/links.js';

export const linksRouter = Router();

linksRouter.post('/', async (req, res) => {
  const parsed = createLinkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'validation_failed',
      details: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    });
    return;
  }

  const link = await createLink(parsed.data);
  res.status(201).json(link);
});

linksRouter.get('/:id', async (req, res) => {
  const link = await getLinkById(req.params.id);
  if (!link) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  res.json(link);
});

linksRouter.patch('/:id', async (req, res) => {
  const wasActive = await deactivateLink(req.params.id);
  if (!wasActive) {
    // либо нет такой ссылки, либо уже неактивна — для PATCH это одно и то же
    res.status(404).json({ error: 'not_found_or_inactive' });
    return;
  }
  res.json({ id: req.params.id, isActive: false });
});