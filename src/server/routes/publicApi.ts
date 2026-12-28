import { Router, type Request } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  isValidTrackingIdFormat,
  parseChannelInput,
} from '../../shared/channelInput.js';
import { getIntegrationReadiness } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import { AuditLogModel, TrackedChannelModel } from '../models/index.js';
import { generateOpaqueTrackingId, sha256Hex } from '../security/crypto.js';
import { createRateLimiter } from '../security/rateLimit.js';

export const publicApiRouter = Router();

const publicReadLimiter = createRateLimiter({
  name: 'public_read',
  windowMs: 60_000,
  max: 60,
});

const publicWriteLimiter = createRateLimiter({
  name: 'public_write',
  windowMs: 60_000,
  max: 20,
});

const trackChannelSchema = z.object({
  platform: z.enum(['youtube', 'instagram']),
  input: z.string().trim().min(1, 'Enter a channel URL, handle, or username.').max(240),
});

function readTrackingIdFromHeader(req: Request): string | null {
  const headerVal = req.headers['x-tracking-id'];
  if (typeof headerVal !== 'string') return null;
  const trimmed = headerVal.trim();
  return isValidTrackingIdFormat(trimmed) ? trimmed : null;
}

/**
 * Generates a fresh opaque tracking identifier without requiring any account or email.
 * The plaintext token is returned once to the browser and NEVER persisted in the database.
 */
publicApiRouter.post('/tracking/session', publicWriteLimiter, (_req, res) => {
  const trackingId = generateOpaqueTrackingId();
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({
    ok: true,
    trackingId,
    storageNotice:
      'Keep this tracking key private. Only its SHA-256 hash is used server-side when MongoDB persistence is enabled. Browser-saved preferences may not transfer to another device.',
  });
});

/**
 * Describes the official Public vs Connected analytics boundaries and live API readiness.
 * Never returns API keys, tokens, or secrets.
 */
publicApiRouter.get('/analytics/capabilities', publicReadLimiter, (_req, res) => {
  res.json({
    ok: true,
    accessModel: 'no_mandatory_login_optional_oauth',
    integrations: getIntegrationReadiness(),
    modes: {
      public: {
        label: 'Public Analytics',
        requiresOAuth: false,
        requiresLogin: false,
        includes: [
          'Public channel profile information',
          'Available public counts and metadata',
          'Public videos and published content items',
          'Daily snapshots collected after tracking starts',
        ],
        unavailableByDesign: [
          'YouTube watch time and retention curves',
          'Exact subscriber gains and losses',
          'Instagram professional account insights (reach, saves, shares, impressions)',
          'Private or unlisted content analytics',
        ],
      },
      connected: {
        label: 'Connected Analytics',
        requiresOAuth: true,
        requiresLogin: false,
        includes: [
          'Authorized private metrics via official read-only APIs',
          'YouTube watch time where available',
          'Subscriber gains and losses where available',
          'Instagram professional account insights where permitted',
          'Advanced individual content analytics',
        ],
      },
    },
  });
});

/**
 * Lists public tracked channels belonging strictly to the caller's tracking key hash.
 * Expects the tracking ID in the `X-Tracking-Id` request header (never in URLs/query strings).
 */
publicApiRouter.get('/channels', publicReadLimiter, async (req, res) => {
  const trackingId = readTrackingIdFromHeader(req);
  if (!trackingId) {
    res.status(400).json({
      ok: false,
      error: 'Missing or invalid X-Tracking-Id header.',
    });
    return;
  }

  const ownerHash = sha256Hex(trackingId);
  res.setHeader('Cache-Control', 'no-store');

  try {
    const db = await connectMongoDB();
    if (!db) {
      res.json({
        ok: true,
        storedIn: 'browser_only',
        databaseConnected: false,
        channels: [],
        note: 'MONGODB_URI is not configured yet. Tracked channels are stored only in this browser session.',
      });
      return;
    }

    const docs = await TrackedChannelModel.find({ trackingOwnerHash: ownerHash })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    res.json({
      ok: true,
      storedIn: 'mongodb',
      databaseConnected: true,
      channels: docs.map((doc) => ({
        id: String(doc._id),
        platform: doc.platform,
        normalizedHandle: doc.normalizedHandle,
        canonicalUrl: doc.canonicalUrl,
        displayName: doc.displayName,
        accessMode: doc.accessMode,
        syncStatus: doc.syncStatus,
        trackingStartedAt: doc.trackingStartedAt,
        lastSyncedAt: doc.lastSyncedAt || null,
      })),
    });
  } catch (err) {
    console.error('[public/channels] list failed:', err);
    res.status(500).json({
      ok: false,
      error: 'Unable to load tracked channels right now.',
    });
  }
});

/**
 * Registers a YouTube channel URL/handle or Instagram username for Public Analytics tracking.
 * Does NOT fetch arbitrary URLs from the server (SSRF-safe) and NEVER requires passwords or OAuth.
 */
publicApiRouter.post('/channels/track', publicWriteLimiter, async (req, res) => {
  let trackingId = readTrackingIdFromHeader(req);
  const parsedBody = trackChannelSchema.safeParse(req.body);

  if (!parsedBody.success) {
    res.status(400).json({
      ok: false,
      error: parsedBody.error.issues[0]?.message || 'Invalid tracking request.',
    });
    return;
  }

  const parsedChannel = parseChannelInput(parsedBody.data.platform, parsedBody.data.input);
  if (!parsedChannel.ok) {
    res.status(400).json({
      ok: false,
      error: parsedChannel.error,
    });
    return;
  }

  let issuedNewTrackingId = false;
  if (!trackingId) {
    trackingId = generateOpaqueTrackingId();
    issuedNewTrackingId = true;
  }

  const ownerHash = sha256Hex(trackingId);
  const nowIso = new Date().toISOString();
  res.setHeader('Cache-Control', 'no-store');

  try {
    const db = await connectMongoDB();
    if (!db) {
      res.status(202).json({
        ok: true,
        storedIn: 'browser_only',
        databaseConnected: false,
        issuedTrackingId: issuedNewTrackingId ? trackingId : undefined,
        channel: {
          id: `local_${parsedChannel.platform}_${sha256Hex(parsedChannel.normalizedHandle).slice(0, 12)}`,
          platform: parsedChannel.platform,
          normalizedHandle: parsedChannel.normalizedHandle,
          canonicalUrl: parsedChannel.canonicalUrl,
          displayName: parsedChannel.displayLabel,
          accessMode: 'public',
          syncStatus: 'pending',
          trackingStartedAt: nowIso,
          lastSyncedAt: null,
        },
        note: 'Saved locally in this browser. Live daily snapshots begin once MONGODB_URI and official platform API keys are configured on the server.',
      });
      return;
    }

    const doc = await TrackedChannelModel.findOneAndUpdate(
      {
        trackingOwnerHash: ownerHash,
        platform: parsedChannel.platform,
        normalizedHandle: parsedChannel.normalizedHandle,
      },
      {
        $setOnInsert: {
          trackingOwnerHash: ownerHash,
          platform: parsedChannel.platform,
          normalizedHandle: parsedChannel.normalizedHandle,
          canonicalUrl: parsedChannel.canonicalUrl,
          displayName: parsedChannel.displayLabel,
          accessMode: 'public',
          syncStatus: 'pending',
          trackingStartedAt: new Date(),
        },
      },
      { upsert: true, new: true }
    ).lean();

    await AuditLogModel.create({
      trackingOwnerHash: ownerHash,
      action: 'channel_track_added',
      platform: parsedChannel.platform,
      outcome: 'success',
      metadata: {
        inputType: parsedChannel.inputType,
        accessMode: 'public',
      },
    });

    res.status(201).json({
      ok: true,
      storedIn: 'mongodb',
      databaseConnected: true,
      issuedTrackingId: issuedNewTrackingId ? trackingId : undefined,
      channel: {
        id: String(doc._id),
        platform: doc.platform,
        normalizedHandle: doc.normalizedHandle,
        canonicalUrl: doc.canonicalUrl,
        displayName: doc.displayName,
        accessMode: doc.accessMode,
        syncStatus: doc.syncStatus,
        trackingStartedAt: doc.trackingStartedAt,
        lastSyncedAt: doc.lastSyncedAt || null,
      },
    });
  } catch (err) {
    console.error('[public/channels/track] failed:', err);
    res.status(500).json({
      ok: false,
      error: 'Unable to register tracked channel right now.',
    });
  }
});

/**
 * Removes a tracked channel scoped strictly to the caller's tracking owner hash.
 */
publicApiRouter.delete('/channels/:channelId', publicWriteLimiter, async (req, res) => {
  const trackingId = readTrackingIdFromHeader(req);
  if (!trackingId) {
    res.status(400).json({
      ok: false,
      error: 'Missing or invalid X-Tracking-Id header.',
    });
    return;
  }

  const channelId = String(req.params.channelId || '').trim();
  if (!channelId || channelId.length > 80) {
    res.status(400).json({ ok: false, error: 'Invalid channel identifier.' });
    return;
  }

  const ownerHash = sha256Hex(trackingId);
  res.setHeader('Cache-Control', 'no-store');

  try {
    const db = await connectMongoDB();
    if (!db || channelId.startsWith('local_')) {
      res.json({ ok: true, removedFrom: 'browser_only', channelId });
      return;
    }

    if (!mongoose.Types.ObjectId.isValid(channelId)) {
      res.status(400).json({ ok: false, error: 'Invalid channel identifier format.' });
      return;
    }

    const removed = await TrackedChannelModel.findOneAndDelete({
      _id: channelId,
      trackingOwnerHash: ownerHash,
    }).lean();

    if (!removed) {
      res.status(404).json({ ok: false, error: 'Tracked channel not found for this tracking key.' });
      return;
    }

    await AuditLogModel.create({
      trackingOwnerHash: ownerHash,
      action: 'channel_track_removed',
      platform: removed.platform,
      outcome: 'success',
    });

    res.json({ ok: true, removedFrom: 'mongodb', channelId });
  } catch (err) {
    console.error('[public/channels/:id] delete failed:', err);
    res.status(500).json({
      ok: false,
      error: 'Unable to remove tracked channel right now.',
    });
  }
});
