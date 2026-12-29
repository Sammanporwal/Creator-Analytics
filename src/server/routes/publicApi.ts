import { Router, type Request } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  isValidTrackingIdFormat,
  parseChannelInput,
} from '../../shared/channelInput.js';
import { getIntegrationReadiness } from '../config/env.js';
import { connectMongoDB } from '../db/mongoose.js';
import {
  AuditLogModel,
  ChannelSnapshotModel,
  ContentItemModel,
  ContentSnapshotModel,
  SyncJobModel,
  TrackedChannelModel,
} from '../models/index.js';
import { generateOpaqueTrackingId, sha256Hex } from '../security/crypto.js';
import { logSecurityEvent } from '../security/logger.js';
import { createRateLimiter } from '../security/rateLimit.js';
import { allowMethods, clientLogKey } from '../security/requestGuard.js';

export const publicApiRouter = Router();

const MAX_TRACKED_CHANNELS_PER_OWNER = 25;
const GUEST_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

const publicReadLimiter = createRateLimiter({
  name: 'public_read',
  windowMs: 60_000,
  max: 60,
});

const publicWriteLimiter = createRateLimiter({
  name: 'public_write',
  windowMs: 60_000,
  max: 15,
});

const sessionCreateLimiter = createRateLimiter({
  name: 'public_session_create',
  windowMs: 60_000,
  max: 10,
});

const trackChannelSchema = z.strictObject({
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
publicApiRouter.all('/tracking/session', allowMethods(['POST']), sessionCreateLimiter, (_req, res) => {
  const trackingId = generateOpaqueTrackingId();
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({
    ok: true,
    trackingId,
    storageNotice:
      'Keep this tracking key private. Only its SHA-256 hash is used server-side when persistence is enabled. Browser-saved preferences may not transfer to another device.',
  });
});

/**
 * Describes the official Public vs Connected analytics boundaries and live API readiness.
 * Never returns API keys, tokens, URIs, or secrets.
 */
publicApiRouter.all('/analytics/capabilities', allowMethods(['GET', 'HEAD']), publicReadLimiter, (_req, res) => {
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
publicApiRouter.all('/channels', allowMethods(['GET']), publicReadLimiter, async (req, res) => {
  const trackingId = readTrackingIdFromHeader(req);
  if (!trackingId) {
    logSecurityEvent(
      'info',
      'invalid_tracking_id',
      { path: '/api/public/channels', method: 'GET' },
      clientLogKey(req)
    );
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
        note: 'Database persistence is not configured yet. Tracked channels are stored only in this browser session.',
      });
      return;
    }

    const docs = await TrackedChannelModel.find({ trackingOwnerHash: ownerHash })
      .sort({ createdAt: -1 })
      .limit(MAX_TRACKED_CHANNELS_PER_OWNER)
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
    logSecurityEvent('error', 'api_error', {
      path: '/api/public/channels',
      method: 'GET',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({
      ok: false,
      error: 'Unable to load tracked channels right now.',
    });
  }
});

/**
 * Registers a YouTube channel URL/handle or Instagram username for Public Analytics tracking.
 * Does NOT fetch arbitrary URLs from the server and NEVER requires passwords or OAuth.
 */
publicApiRouter.all('/channels/track', allowMethods(['POST']), publicWriteLimiter, async (req, res) => {
  let trackingId = readTrackingIdFromHeader(req);
  const parsedBody = trackChannelSchema.safeParse(req.body);

  if (!parsedBody.success) {
    logSecurityEvent(
      'info',
      'invalid_input',
      { path: '/api/public/channels/track' },
      clientLogKey(req)
    );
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
  const now = new Date();
  const expiresAt = new Date(now.getTime() + GUEST_RETENTION_MS);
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
          trackingStartedAt: now.toISOString(),
          lastSyncedAt: null,
        },
        note: 'Saved locally in this browser. Live daily snapshots begin once server persistence and official platform API credentials are configured.',
      });
      return;
    }

    // Check whether this exact channel already exists before enforcing the per-owner limit.
    const existing = await TrackedChannelModel.findOne({
      trackingOwnerHash: ownerHash,
      platform: parsedChannel.platform,
      normalizedHandle: parsedChannel.normalizedHandle,
    })
      .select({ _id: 1 })
      .lean();

    if (!existing) {
      const currentCount = await TrackedChannelModel.countDocuments({
        trackingOwnerHash: ownerHash,
      });
      if (currentCount >= MAX_TRACKED_CHANNELS_PER_OWNER) {
        logSecurityEvent(
          'warn',
          'tracking_limit_reached',
          { platform: parsedChannel.platform, limit: MAX_TRACKED_CHANNELS_PER_OWNER },
          clientLogKey(req)
        );
        res.status(429).json({
          ok: false,
          error: `Guest tracking limit reached (maximum ${MAX_TRACKED_CHANNELS_PER_OWNER} channels per tracking key). Remove an existing channel to add another.`,
        });
        return;
      }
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
          trackingStartedAt: now,
        },
        $set: { expiresAt },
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
    logSecurityEvent('info', 'channel_track_added', {
      platform: parsedChannel.platform,
      inputType: parsedChannel.inputType,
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
    logSecurityEvent('error', 'api_error', {
      path: '/api/public/channels/track',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({
      ok: false,
      error: 'Unable to register tracked channel right now.',
    });
  }
});

/**
 * Removes a tracked channel and cascades removal of its snapshots, content items, and sync jobs,
 * strictly scoped to the caller's tracking owner hash.
 */
publicApiRouter.all('/channels/:channelId', allowMethods(['DELETE']), publicWriteLimiter, async (req, res) => {
  const trackingId = readTrackingIdFromHeader(req);
  if (!trackingId) {
    logSecurityEvent(
      'info',
      'invalid_tracking_id',
      { path: '/api/public/channels/:id', method: 'DELETE' },
      clientLogKey(req)
    );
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

    // Cascade deletion to prevent orphaned records belonging to the removed channel.
    await Promise.all([
      ChannelSnapshotModel.deleteMany({ trackedChannelId: removed._id }),
      ContentSnapshotModel.deleteMany({ trackedChannelId: removed._id }),
      ContentItemModel.deleteMany({ trackedChannelId: removed._id }),
      SyncJobModel.deleteMany({ trackedChannelId: removed._id }),
    ]);

    await AuditLogModel.create({
      trackingOwnerHash: ownerHash,
      action: 'channel_track_removed',
      platform: removed.platform,
      outcome: 'success',
    });
    logSecurityEvent('info', 'channel_track_removed', { platform: removed.platform });

    res.json({ ok: true, removedFrom: 'mongodb', channelId });
  } catch (err) {
    logSecurityEvent('error', 'api_error', {
      path: '/api/public/channels/:id',
      method: 'DELETE',
      errorName: err instanceof Error ? err.name : 'UnknownError',
    });
    res.status(500).json({
      ok: false,
      error: 'Unable to remove tracked channel right now.',
    });
  }
});
