import { Router } from 'express';
import { createLinkSchema } from '../schemas/link.js';
import { createLink } from '../services/links.js';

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
