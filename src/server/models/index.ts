import mongoose, { Schema, type Model, type Document } from 'mongoose';

/**
 * Privacy-first CreatorPulse Mongoose data model.
 *
 * Official access model: NO MANDATORY LOGIN + OPTIONAL OAUTH.
 * None of the core collections depend on a mandatory `users` collection.
 * Guest-tracked channels are scoped by a SHA-256 hash of an opaque tracking ID
 * (`trackingOwnerHash`), never by a plaintext tracking ID or email/password.
 */

export type SocialPlatform = 'youtube' | 'instagram';
export type DataAccessMode = 'public' | 'connected';

export interface IEncryptedToken {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

const EncryptedTokenSchema = new Schema<IEncryptedToken>(
  {
    ciphertext: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    keyVersion: { type: String, required: true },
  },
  { _id: false }
);

/**
 * 1. trackedChannels
 * Public or connected channels registered by a guest tracking key (or optional future account).
 */
export interface ITrackedChannel extends Document {
  trackingOwnerHash: string; // SHA-256 digest of opaque guest tracking ID
  platform: SocialPlatform;
  normalizedHandle: string; // e.g. "@studiohandle" or "UC..."
  externalChannelId?: string; // Populated once resolved by official API
  canonicalUrl: string;
  displayName: string;
  accessMode: DataAccessMode; // 'public' by default; 'connected' only with active OAuth grant
  connectedAccountId?: mongoose.Types.ObjectId;
  syncStatus: 'pending' | 'active' | 'paused' | 'error';
  lastSyncedAt?: Date;
  trackingStartedAt: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DEFAULT_GUEST_RETENTION_MS = 180 * 24 * 60 * 60 * 1000; // 180 days rolling retention

const TrackedChannelSchema = new Schema<ITrackedChannel>(
  {
    trackingOwnerHash: { type: String, required: true, index: true },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    normalizedHandle: { type: String, required: true, trim: true, maxlength: 120 },
    externalChannelId: { type: String, trim: true, maxlength: 120 },
    canonicalUrl: { type: String, required: true, trim: true, maxlength: 300 },
    displayName: { type: String, required: true, trim: true, maxlength: 120 },
    accessMode: { type: String, enum: ['public', 'connected'], default: 'public' },
    connectedAccountId: { type: Schema.Types.ObjectId, ref: 'ConnectedAccount' },
    syncStatus: {
      type: String,
      enum: ['pending', 'active', 'paused', 'error'],
      default: 'pending',
    },
    lastSyncedAt: { type: Date },
    trackingStartedAt: { type: Date, default: () => new Date() },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + DEFAULT_GUEST_RETENTION_MS),
    },
  },
  { timestamps: true, collection: 'trackedChannels' }
);
TrackedChannelSchema.index(
  { trackingOwnerHash: 1, platform: 1, normalizedHandle: 1 },
  { unique: true }
);
TrackedChannelSchema.index({ trackingOwnerHash: 1, createdAt: -1 });
TrackedChannelSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * 2. connectedAccounts
 * Optional OAuth connections storing strictly read-only scopes and AES-256-GCM encrypted tokens.
 * Ownership is scoped strictly to an independent private `sessionOwnerId` — NEVER to a guest
 * `trackingOwnerHash` (`X-Tracking-Id` cannot authorize private account access).
 */
export interface IConnectedAccount extends Document {
  sessionOwnerId: string;
  trackingOwnerHash?: string; // Legacy metadata only; never accepted for private authentication
  platform: SocialPlatform;
  externalAccountId: string;
  accountLabel: string;
  accountType?: 'personal' | 'creator' | 'business' | 'professional' | 'channel';
  scopes: string[];
  accessTokenEncrypted?: IEncryptedToken;
  refreshTokenEncrypted?: IEncryptedToken;
  tokenType?: string;
  tokenExpiresAt?: Date;
  analyticsPermissionGranted?: boolean;
  lastRefreshedAt?: Date;
  lastSyncedAt?: Date;
  status: 'active' | 'revoked' | 'expired' | 'error';
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ConnectedAccountSchema = new Schema<IConnectedAccount>(
  {
    sessionOwnerId: { type: String, required: true, index: true },
    trackingOwnerHash: { type: String, index: true },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    externalAccountId: { type: String, required: true, trim: true, maxlength: 120 },
    accountLabel: { type: String, required: true, trim: true, maxlength: 160 },
    accountType: {
      type: String,
      enum: ['personal', 'creator', 'business', 'professional', 'channel'],
    },
    scopes: { type: [String], default: [] },
    // Hidden by default from normal queries; opt in explicitly via .select('+accessTokenEncrypted +refreshTokenEncrypted').
    // Optional so revocation can $unset both access and refresh tokens cleanly.
    accessTokenEncrypted: { type: EncryptedTokenSchema, select: false },
    refreshTokenEncrypted: { type: EncryptedTokenSchema, select: false },
    tokenType: { type: String, trim: true, maxlength: 32 },
    tokenExpiresAt: { type: Date },
    analyticsPermissionGranted: { type: Boolean, default: false },
    lastRefreshedAt: { type: Date },
    lastSyncedAt: { type: Date },
    status: {
      type: String,
      enum: ['active', 'revoked', 'expired', 'error'],
      default: 'active',
    },
    revokedAt: { type: Date },
  },
  { timestamps: true, collection: 'connectedAccounts' }
);
ConnectedAccountSchema.index(
  { sessionOwnerId: 1, platform: 1, externalAccountId: 1 },
  { unique: true }
);
ConnectedAccountSchema.index({ sessionOwnerId: 1, platform: 1, status: 1 });

/**
 * 2a. oauthStates
 * Single-use, short-lived (10 min TTL) OAuth 2.0 state records persisted in MongoDB.
 * Stores SHA-256 hashes of `state` and browser-binding `nonce`, and AES-256-GCM encrypted PKCE `codeVerifier`.
 */
export interface IOAuthState extends Document {
  stateHash: string;
  platform: SocialPlatform;
  sessionOwnerId: string;
  existingSessionTokenHash?: string;
  browserNonceHash: string;
  codeVerifierEncrypted: IEncryptedToken;
  redirectUri: string;
  usedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
}

const OAuthStateSchema = new Schema<IOAuthState>(
  {
    stateHash: { type: String, required: true, unique: true, maxlength: 64 },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    sessionOwnerId: { type: String, required: true, index: true, maxlength: 120 },
    existingSessionTokenHash: { type: String, maxlength: 64 },
    browserNonceHash: { type: String, required: true, maxlength: 64 },
    codeVerifierEncrypted: { type: EncryptedTokenSchema, required: true },
    redirectUri: { type: String, required: true, trim: true, maxlength: 300 },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'oauthStates' }
);
OAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
OAuthStateSchema.index({ stateHash: 1, platform: 1, usedAt: 1 });

/**
 * 2b. privateSessions
 * Independent private sessions created ONLY after legitimate OAuth callback completion.
 * Stores SHA-256 digests of `cps_...` tokens — raw session tokens are NEVER persisted.
 */
export interface IPrivateSession extends Document {
  tokenHash: string;
  sessionOwnerId: string;
  connectedAccountIds: mongoose.Types.ObjectId[];
  platforms: SocialPlatform[];
  status: 'active' | 'revoked' | 'expired';
  rotationGeneration: number;
  lastRotatedAt: Date;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PrivateSessionSchema = new Schema<IPrivateSession>(
  {
    tokenHash: { type: String, required: true, unique: true, maxlength: 64 },
    sessionOwnerId: { type: String, required: true, index: true, maxlength: 120 },
    connectedAccountIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'ConnectedAccount' }],
      default: [],
    },
    platforms: {
      type: [{ type: String, enum: ['youtube', 'instagram'] }],
      default: [],
    },
    status: {
      type: String,
      enum: ['active', 'revoked', 'expired'],
      default: 'active',
      index: true,
    },
    rotationGeneration: { type: Number, default: 0, min: 0 },
    lastRotatedAt: { type: Date, default: () => new Date() },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
  },
  { timestamps: true, collection: 'privateSessions' }
);
PrivateSessionSchema.index({ sessionOwnerId: 1, status: 1 });
PrivateSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * 3. channelSnapshots
 * Daily channel-level snapshots collected after tracking starts.
 * Private fields stay null/undefined unless collected via a valid OAuth connection.
 */
export interface IChannelSnapshot extends Document {
  trackedChannelId: mongoose.Types.ObjectId;
  platform: SocialPlatform;
  snapshotDate: string; // YYYY-MM-DD in channel timezone
  accessMode: DataAccessMode;
  publicMetrics: {
    followersOrSubscribers?: number;
    totalViews?: number;
    mediaOrVideoCount?: number;
  };
  connectedMetrics?: {
    watchTimeMinutes?: number;
    subscribersGained?: number;
    subscribersLost?: number;
    reach?: number;
    profileViews?: number;
    impressions?: number;
  };
  createdAt: Date;
}

const ChannelSnapshotSchema = new Schema<IChannelSnapshot>(
  {
    trackedChannelId: {
      type: Schema.Types.ObjectId,
      ref: 'TrackedChannel',
      required: true,
      index: true,
    },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    snapshotDate: { type: String, required: true },
    accessMode: { type: String, enum: ['public', 'connected'], required: true, default: 'public' },
    publicMetrics: {
      followersOrSubscribers: { type: Number },
      totalViews: { type: Number },
      mediaOrVideoCount: { type: Number },
    },
    connectedMetrics: {
      watchTimeMinutes: { type: Number },
      subscribersGained: { type: Number },
      subscribersLost: { type: Number },
      reach: { type: Number },
      profileViews: { type: Number },
      impressions: { type: Number },
    },
  },
  { timestamps: true, collection: 'channelSnapshots' }
);
ChannelSnapshotSchema.index({ trackedChannelId: 1, snapshotDate: 1 }, { unique: true });
ChannelSnapshotSchema.index({ trackedChannelId: 1, snapshotDate: -1 });

/**
 * 4. contentItems
 * Individual YouTube videos/Shorts or Instagram Reels/posts belonging to a tracked channel.
 */
export interface IContentItem extends Document {
  trackedChannelId: mongoose.Types.ObjectId;
  platform: SocialPlatform;
  externalContentId: string;
  contentType: 'youtube_video' | 'youtube_short' | 'instagram_reel' | 'instagram_post';
  titleOrCaption: string;
  canonicalUrl?: string;
  thumbnailUrl?: string;
  durationSeconds?: number;
  publishedAt?: Date;
  accessMode: DataAccessMode;
  latestPublicMetrics: {
    views?: number;
    likes?: number;
    comments?: number;
  };
  latestConnectedMetrics?: {
    watchTimeMinutes?: number;
    averageViewDurationSeconds?: number;
    clickThroughRatePct?: number;
    reach?: number;
    saves?: number;
    shares?: number;
    completionRatePct?: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

const ContentItemSchema = new Schema<IContentItem>(
  {
    trackedChannelId: {
      type: Schema.Types.ObjectId,
      ref: 'TrackedChannel',
      required: true,
      index: true,
    },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    externalContentId: { type: String, required: true, trim: true },
    contentType: {
      type: String,
      enum: ['youtube_video', 'youtube_short', 'instagram_reel', 'instagram_post'],
      required: true,
    },
    titleOrCaption: { type: String, required: true, trim: true },
    canonicalUrl: { type: String, trim: true },
    thumbnailUrl: { type: String, trim: true },
    durationSeconds: { type: Number },
    publishedAt: { type: Date },
    accessMode: { type: String, enum: ['public', 'connected'], required: true, default: 'public' },
    latestPublicMetrics: {
      views: { type: Number },
      likes: { type: Number },
      comments: { type: Number },
    },
    latestConnectedMetrics: {
      watchTimeMinutes: { type: Number },
      averageViewDurationSeconds: { type: Number },
      clickThroughRatePct: { type: Number },
      reach: { type: Number },
      saves: { type: Number },
      shares: { type: Number },
      completionRatePct: { type: Number },
    },
  },
  { timestamps: true, collection: 'contentItems' }
);
ContentItemSchema.index({ trackedChannelId: 1, externalContentId: 1 }, { unique: true });

/**
 * 5. contentSnapshots
 * Daily historical snapshots per individual video or Reel.
 */
export interface IContentSnapshot extends Document {
  contentItemId: mongoose.Types.ObjectId;
  trackedChannelId: mongoose.Types.ObjectId;
  platform: SocialPlatform;
  snapshotDate: string; // YYYY-MM-DD
  accessMode: DataAccessMode;
  publicMetrics: {
    views?: number;
    likes?: number;
    comments?: number;
  };
  connectedMetrics?: {
    watchTimeMinutes?: number;
    averageViewDurationSeconds?: number;
    reach?: number;
    saves?: number;
    shares?: number;
  };
  createdAt: Date;
}

const ContentSnapshotSchema = new Schema<IContentSnapshot>(
  {
    contentItemId: {
      type: Schema.Types.ObjectId,
      ref: 'ContentItem',
      required: true,
      index: true,
    },
    trackedChannelId: {
      type: Schema.Types.ObjectId,
      ref: 'TrackedChannel',
      required: true,
      index: true,
    },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    snapshotDate: { type: String, required: true },
    accessMode: { type: String, enum: ['public', 'connected'], required: true, default: 'public' },
    publicMetrics: {
      views: { type: Number },
      likes: { type: Number },
      comments: { type: Number },
    },
    connectedMetrics: {
      watchTimeMinutes: { type: Number },
      averageViewDurationSeconds: { type: Number },
      reach: { type: Number },
      saves: { type: Number },
      shares: { type: Number },
    },
  },
  { timestamps: true, collection: 'contentSnapshots' }
);
ContentSnapshotSchema.index({ contentItemId: 1, snapshotDate: 1 }, { unique: true });
ContentSnapshotSchema.index({ trackedChannelId: 1, snapshotDate: -1 });

/**
 * 6. syncJobs
 * Background job log ready for Redis + BullMQ workers.
 */
export interface ISyncJob extends Document {
  trackedChannelId?: mongoose.Types.ObjectId;
  connectedAccountId?: mongoose.Types.ObjectId;
  platform: SocialPlatform;
  jobType: 'public_channel_snapshot' | 'public_content_sync' | 'connected_insights_sync' | 'backfill';
  queueJobId?: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  attempts: number;
  startedAt?: Date;
  finishedAt?: Date;
  errorCode?: string;
  errorSummary?: string;
  createdAt: Date;
  updatedAt: Date;
}

const SyncJobSchema = new Schema<ISyncJob>(
  {
    trackedChannelId: { type: Schema.Types.ObjectId, ref: 'TrackedChannel', index: true },
    connectedAccountId: { type: Schema.Types.ObjectId, ref: 'ConnectedAccount', index: true },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    jobType: {
      type: String,
      enum: ['public_channel_snapshot', 'public_content_sync', 'connected_insights_sync', 'backfill'],
      required: true,
    },
    queueJobId: { type: String, trim: true },
    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed', 'cancelled'],
      default: 'queued',
      index: true,
    },
    attempts: { type: Number, default: 0 },
    startedAt: { type: Date },
    finishedAt: { type: Date },
    errorCode: { type: String, trim: true },
    errorSummary: { type: String, trim: true },
  },
  { timestamps: true, collection: 'syncJobs' }
);
SyncJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 }); // 30-day job log retention

/**
 * 7. auditLogs
 * Privacy-safe audit trail of tracking additions/removals, OAuth grants/revocations, and denials.
 * Never store plaintext tracking IDs, OAuth tokens, or passwords in audit logs.
 */
export interface IAuditLog extends Document {
  trackingOwnerHash?: string;
  action:
    | 'channel_track_added'
    | 'channel_track_removed'
    | 'oauth_connect_requested'
    | 'oauth_connected'
    | 'oauth_disconnected'
    | 'oauth_revoked'
    | 'oauth_state_invalid'
    | 'oauth_token_refreshed'
    | 'oauth_token_refresh_failed'
    | 'youtube_analytics_fetched'
    | 'private_access_denied'
    | 'private_session_revoked'
    | 'cross_account_access_denied'
    | 'contact_inquiry_submitted';
  platform?: SocialPlatform;
  outcome: 'success' | 'denied' | 'failed';
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    trackingOwnerHash: { type: String, index: true },
    action: {
      type: String,
      enum: [
        'channel_track_added',
        'channel_track_removed',
        'oauth_connect_requested',
        'oauth_connected',
        'oauth_disconnected',
        'oauth_revoked',
        'oauth_state_invalid',
        'oauth_token_refreshed',
        'oauth_token_refresh_failed',
        'youtube_analytics_fetched',
        'private_access_denied',
        'private_session_revoked',
        'cross_account_access_denied',
        'contact_inquiry_submitted',
      ],
      required: true,
      index: true,
    },
    platform: { type: String, enum: ['youtube', 'instagram'] },
    outcome: { type: String, enum: ['success', 'denied', 'failed'], required: true },
    metadata: {
      type: Schema.Types.Mixed,
      validate: {
        validator(val: unknown) {
          if (val === undefined || val === null) return true;
          if (typeof val !== 'object' || Array.isArray(val)) return false;
          const entries = Object.entries(val as Record<string, unknown>);
          if (entries.length > 16) return false;
          return entries.every(([k, v]) => {
            if (!k || k.startsWith('$') || k.includes('.')) return false;
            return (
              v === null ||
              typeof v === 'boolean' ||
              typeof v === 'number' ||
              (typeof v === 'string' && v.length <= 200)
            );
          });
        },
        message: 'Audit log metadata must be a flat map of primitive values.',
      },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'auditLogs' }
);
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 }); // 90-day audit trail retention

/**
 * Contact inquiries (existing public contact form collection).
 */
export interface IContactInquiry extends Document {
  name: string;
  email: string;
  company?: string;
  topic: 'early_access' | 'studio_plan' | 'technical' | 'general';
  message: string;
  createdAt: Date;
}

const ContactInquirySchema = new Schema<IContactInquiry>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 160 },
    company: { type: String, trim: true, maxlength: 120 },
    topic: {
      type: String,
      enum: ['early_access', 'studio_plan', 'technical', 'general'],
      default: 'general',
    },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: true, collection: 'contactInquiries' }
);
ContactInquirySchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 }); // 180-day inquiry retention

function getOrCreateModel<T extends Document>(name: string, schema: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) || mongoose.model<T>(name, schema);
}

// Primary Phase 3A privacy-first collections (no mandatory users collection)
export const TrackedChannelModel = getOrCreateModel<ITrackedChannel>(
  'TrackedChannel',
  TrackedChannelSchema
);
export const ConnectedAccountModel = getOrCreateModel<IConnectedAccount>(
  'ConnectedAccount',
  ConnectedAccountSchema
);
export const OAuthStateModel = getOrCreateModel<IOAuthState>(
  'OAuthState',
  OAuthStateSchema
);
export const PrivateSessionModel = getOrCreateModel<IPrivateSession>(
  'PrivateSession',
  PrivateSessionSchema
);
export const ChannelSnapshotModel = getOrCreateModel<IChannelSnapshot>(
  'ChannelSnapshot',
  ChannelSnapshotSchema
);
export const ContentItemModel = getOrCreateModel<IContentItem>('ContentItem', ContentItemSchema);
export const ContentSnapshotModel = getOrCreateModel<IContentSnapshot>(
  'ContentSnapshot',
  ContentSnapshotSchema
);
export const SyncJobModel = getOrCreateModel<ISyncJob>('SyncJob', SyncJobSchema);
export const AuditLogModel = getOrCreateModel<IAuditLog>('AuditLog', AuditLogSchema);
export const ContactInquiryModel = getOrCreateModel<IContactInquiry>(
  'ContactInquiry',
  ContactInquirySchema
);
