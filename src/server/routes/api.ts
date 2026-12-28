import { Router } from 'express';
import { z } from 'zod';
import { getIntegrationReadiness } from '../config/env.js';
import { connectMongoDB, isMongoConnected } from '../db/mongoose.js';
import { AuditLogModel, ContactInquiryModel } from '../models/index.js';
import { createRateLimiter } from '../security/rateLimit.js';
import { privateApiRouter } from './privateApi.js';
import { publicApiRouter } from './publicApi.js';

export const apiRouter = Router();

const contactLimiter = createRateLimiter({
  name: 'contact_form',
  windowMs: 60_000,
  max: 10,
});

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your name.').max(100),
  email: z.string().trim().email('Please enter a valid email address.').max(160),
  company: z.string().trim().max(120).optional().default(''),
  topic: z.enum(['early_access', 'studio_plan', 'technical', 'general']).default('general'),
  message: z.string().trim().min(10, 'Message must be at least 10 characters.').max(2000),
});

// Bounded in-memory fallback for foundation preview when MONGODB_URI is not set.
const previewInquiries: Array<{ id: string; receivedAt: string; topic: string }> = [];

// Separated public & private analytics routers
apiRouter.use('/public', publicApiRouter);
apiRouter.use('/private', privateApiRouter);

apiRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'creator-analytics-foundation',
    accessModel: 'no_mandatory_login_optional_oauth',
    timestamp: new Date().toISOString(),
    databaseConnected: isMongoConnected(),
    integrations: getIntegrationReadiness(),
  });
});

apiRouter.post('/contact', contactLimiter, async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    res.status(400).json({
      ok: false,
      error: 'Please check the highlighted fields.',
      fieldErrors,
    });
    return;
  }

  try {
    const db = await connectMongoDB();
    if (db) {
      const created = await ContactInquiryModel.create({
        name: parsed.data.name,
        email: parsed.data.email,
        company: parsed.data.company || undefined,
        topic: parsed.data.topic,
        message: parsed.data.message,
      });
      await AuditLogModel.create({
        action: 'contact_inquiry_submitted',
        outcome: 'success',
        metadata: { topic: parsed.data.topic },
      });
      res.status(201).json({
        ok: true,
        storedIn: 'mongodb',
        referenceId: String(created._id),
      });
      return;
    }

    const referenceId = `inq_${Date.now().toString(36)}`;
    if (previewInquiries.length >= 100) previewInquiries.shift();
    previewInquiries.push({
      id: referenceId,
      receivedAt: new Date().toISOString(),
      topic: parsed.data.topic,
    });

    res.status(202).json({
      ok: true,
      storedIn: 'preview',
      referenceId,
      message: 'Received in preview mode. Configure MONGODB_URI to persist inquiries.',
    });
  } catch (err) {
    console.error('[contact] failed to handle inquiry:', err);
    res.status(500).json({
      ok: false,
      error: 'Unable to submit your inquiry right now. Please try again later.',
    });
  }
});
