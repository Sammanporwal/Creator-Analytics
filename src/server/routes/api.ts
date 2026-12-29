import { Router } from 'express';
import { z } from 'zod';
import { connectMongoDB, getMongoConnectionStatus } from '../db/mongoose.js';
import { AuditLogModel, ContactInquiryModel } from '../models/index.js';
import { logSecurityEvent } from '../security/logger.js';
import { createRateLimiter } from '../security/rateLimit.js';
import {
  allowMethods,
  clientLogKey,
  rejectUnsafeKeys,
  verifyRequestOrigin,
} from '../security/requestGuard.js';
import { privateApiRouter } from './privateApi.js';
import { publicApiRouter } from './publicApi.js';

export const apiRouter = Router();

// Global API hardening middleware
apiRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
});

const globalApiLimiter = createRateLimiter({
  name: 'api_global',
  windowMs: 60_000,
  max: 120,
  failClosed: false,
});

const contactLimiter = createRateLimiter({
  name: 'contact_form',
  windowMs: 60_000,
  max: 5,
  failClosed: true,
});

apiRouter.use(globalApiLimiter);
apiRouter.use(rejectUnsafeKeys);
apiRouter.use(verifyRequestOrigin);

const contactSchema = z.strictObject({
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

// Minimal read-only health endpoint — never exposes URIs, credentials, internal errors, or config details.
apiRouter.all('/health', allowMethods(['GET', 'HEAD']), (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    timestamp: new Date().toISOString(),
    database: {
      status: getMongoConnectionStatus(),
    },
  });
});

apiRouter.all('/contact', allowMethods(['POST']), contactLimiter, async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    logSecurityEvent(
      'info',
      'invalid_input',
      { path: '/api/contact', issueCount: parsed.error.issues.length },
      clientLogKey(req)
    );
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
      message: 'Received in preview mode. Configure database persistence to store inquiries.',
    });
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: '/api/contact',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({
      ok: false,
      error: 'Unable to submit your inquiry right now. Please try again later.',
    });
  }
});

// Explicit JSON 404 for unknown /api/* paths so they never fall through to SPA HTML.
apiRouter.use((_req, res) => {
  res.status(404).json({ ok: false, error: 'API endpoint not found.' });
});
