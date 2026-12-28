import { getServerEnv } from '../config/env.js';

/**
 * Queue architecture scaffold prepared for Redis + BullMQ.
 *
 * Guest-tracked public jobs do NOT require a mandatory user account; they reference
 * `trackedChannelId` and `accessMode` ('public' vs 'connected').
 */

export const QUEUE_NAMES = {
  YOUTUBE_CHANNEL_SYNC: 'youtube-channel-sync',
  YOUTUBE_VIDEO_SYNC: 'youtube-video-sync',
  INSTAGRAM_ACCOUNT_SYNC: 'instagram-account-sync',
  INSTAGRAM_REELS_SYNC: 'instagram-reels-sync',
  DAILY_SNAPSHOT_ROLLUP: 'daily-snapshot-rollup',
  REPORT_EXPORT: 'report-export',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface SyncJobPayload {
  trackedChannelId: string;
  connectedAccountId?: string;
  accessMode: 'public' | 'connected';
  platform: 'youtube' | 'instagram';
  requestedAt: string;
  reason: 'scheduled_daily' | 'manual_refresh' | 'initial_backfill';
}

export interface ReportExportPayload {
  reportId: string;
  trackingOwnerHash: string;
  dateRangeStart: string;
  dateRangeEnd: string;
  format: 'csv' | 'pdf';
}

export interface QueueEnqueueResult {
  enqueued: boolean;
  reason: string;
  queue: QueueName;
}

export async function enqueueSyncJob(
  queue: QueueName,
  _payload: SyncJobPayload | ReportExportPayload
): Promise<QueueEnqueueResult> {
  const { redisUrl } = getServerEnv();
  if (!redisUrl) {
    return {
      enqueued: false,
      queue,
      reason: 'REDIS_URL is not configured yet. Background workers are inactive in foundation mode.',
    };
  }

  // Wire BullMQ Queue producer here once REDIS_URL and worker service are provisioned.
  return {
    enqueued: false,
    queue,
    reason: 'BullMQ worker adapter is scaffolded and awaiting package activation.',
  };
}
