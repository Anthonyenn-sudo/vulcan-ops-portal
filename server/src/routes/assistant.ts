import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { askVulcanAssistant } from '../services/assistant.js';

export const assistantRouter = Router();

assistantRouter.get('/status', requireAuth, (_req, res) => {
  res.json({
    configured: config.isGeminiConfigured(),
    model: config.gemini.model,
  });
});

assistantRouter.post('/ask', requireAuth, async (req, res, next) => {
  try {
    const parsed = z
      .object({
        question: z.string().min(2).max(2000),
        focusRequestId: z.coerce.number().int().positive().nullable().optional(),
        history: z
          .array(
            z.object({
              role: z.enum(['user', 'assistant']),
              content: z.string().max(4000),
            })
          )
          .max(10)
          .optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid question.' });
      return;
    }

    const result = await askVulcanAssistant({
      user: req.user!,
      question: parsed.data.question.trim(),
      history: parsed.data.history,
      focusRequestId: parsed.data.focusRequestId ?? null,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
