import { z } from 'zod';

export const createLinkSchema = z.object({
  targetUrl: z.url({ protocol: /^https?$/ }).max(2048),
  expiresAt: z.iso.datetime().optional(),
});

export type CreateLinkInput = z.infer<typeof createLinkSchema>;
