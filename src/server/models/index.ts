import mongoose, { Schema, type Model, type Document } from 'mongoose';

export type SocialPlatform = 'youtube' | 'instagram';

export interface IUser extends Document {
  email: string;
  name: string;
  passwordHash: string;
  role: 'owner' | 'member';
  plan: 'starter' | 'creator' | 'studio';
  timezone: string;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['owner', 'member'], default: 'owner' },
    plan: { type: String, enum: ['starter', 'creator', 'studio'], default: 'starter' },
    timezone: { type: String, default: 'UTC' },
  },
  { timestamps: true }
);

export interface IConnectedChannel extends Document {
  userId: mongoose.Types.ObjectId;
  platform: SocialPlatform;
  externalChannelId: string;
  handle: string;
  displayName: string;
  syncStatus: 'pending' | 'active' | 'paused' | 'error';
  lastSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ConnectedChannelSchema = new Schema<IConnectedChannel>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    externalChannelId: { type: String, required: true, trim: true },
    handle: { type: String, required: true, trim: true },
    displayName: { type: String, required: true, trim: true },
    syncStatus: {
      type: String,
      enum: ['pending', 'active', 'paused', 'error'],
      default: 'pending',
    },
    lastSyncedAt: { type: Date },
  },
  { timestamps: true }
);
ConnectedChannelSchema.index({ platform: 1, externalChannelId: 1 }, { unique: true });

export interface IDailyMetricSnapshot extends Document {
  channelId: mongoose.Types.ObjectId;
  platform: SocialPlatform;
  snapshotDate: string; // YYYY-MM-DD in channel timezone
  followersCount: number;
  followersDelta: number;
  viewsOrReach: number;
  watchTimeMinutes?: number;
  impressions?: number;
  engagements: number;
  createdAt: Date;
}

const DailyMetricSnapshotSchema = new Schema<IDailyMetricSnapshot>(
  {
    channelId: { type: Schema.Types.ObjectId, ref: 'ConnectedChannel', required: true, index: true },
    platform: { type: String, enum: ['youtube', 'instagram'], required: true },
    snapshotDate: { type: String, required: true },
    followersCount: { type: Number, required: true, default: 0 },
    followersDelta: { type: Number, required: true, default: 0 },
    viewsOrReach: { type: Number, required: true, default: 0 },
    watchTimeMinutes: { type: Number },
    impressions: { type: Number },
    engagements: { type: Number, required: true, default: 0 },
  },
  { timestamps: true }
);
DailyMetricSnapshotSchema.index({ channelId: 1, snapshotDate: 1 }, { unique: true });

export interface IVideoMetric extends Document {
  channelId: mongoose.Types.ObjectId;
  externalVideoId: string;
  title: string;
  publishedAt: Date;
  durationSeconds: number;
  format: 'long_form' | 'short';
  views: number;
  likes: number;
  comments: number;
  averageViewDurationSeconds: number;
  clickThroughRatePct: number;
}

const VideoMetricSchema = new Schema<IVideoMetric>(
  {
    channelId: { type: Schema.Types.ObjectId, ref: 'ConnectedChannel', required: true, index: true },
    externalVideoId: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    publishedAt: { type: Date, required: true },
    durationSeconds: { type: Number, required: true, default: 0 },
    format: { type: String, enum: ['long_form', 'short'], default: 'long_form' },
    views: { type: Number, default: 0 },
    likes: { type: Number, default: 0 },
    comments: { type: Number, default: 0 },
    averageViewDurationSeconds: { type: Number, default: 0 },
    clickThroughRatePct: { type: Number, default: 0 },
  },
  { timestamps: true }
);
VideoMetricSchema.index({ channelId: 1, externalVideoId: 1 }, { unique: true });

export interface IReelMetric extends Document {
  channelId: mongoose.Types.ObjectId;
  externalReelId: string;
  captionPreview: string;
  publishedAt: Date;
  durationSeconds: number;
  plays: number;
  reach: number;
  saves: number;
  shares: number;
  comments: number;
  likes: number;
  completionRatePct: number;
}

const ReelMetricSchema = new Schema<IReelMetric>(
  {
    channelId: { type: Schema.Types.ObjectId, ref: 'ConnectedChannel', required: true, index: true },
    externalReelId: { type: String, required: true, trim: true },
    captionPreview: { type: String, required: true, trim: true },
    publishedAt: { type: Date, required: true },
    durationSeconds: { type: Number, required: true, default: 0 },
    plays: { type: Number, default: 0 },
    reach: { type: Number, default: 0 },
    saves: { type: Number, default: 0 },
    shares: { type: Number, default: 0 },
    comments: { type: Number, default: 0 },
    likes: { type: Number, default: 0 },
    completionRatePct: { type: Number, default: 0 },
  },
  { timestamps: true }
);
ReelMetricSchema.index({ channelId: 1, externalReelId: 1 }, { unique: true });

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
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    company: { type: String, trim: true },
    topic: {
      type: String,
      enum: ['early_access', 'studio_plan', 'technical', 'general'],
      default: 'general',
    },
    message: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

function getOrCreateModel<T extends Document>(name: string, schema: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) || mongoose.model<T>(name, schema);
}

export const UserModel = getOrCreateModel<IUser>('User', UserSchema);
export const ConnectedChannelModel = getOrCreateModel<IConnectedChannel>(
  'ConnectedChannel',
  ConnectedChannelSchema
);
export const DailyMetricSnapshotModel = getOrCreateModel<IDailyMetricSnapshot>(
  'DailyMetricSnapshot',
  DailyMetricSnapshotSchema
);
export const VideoMetricModel = getOrCreateModel<IVideoMetric>('VideoMetric', VideoMetricSchema);
export const ReelMetricModel = getOrCreateModel<IReelMetric>('ReelMetric', ReelMetricSchema);
export const ContactInquiryModel = getOrCreateModel<IContactInquiry>(
  'ContactInquiry',
  ContactInquirySchema
);
