import mongoose, { type ClientSession } from 'mongoose';
import {
  AuditLogModel,
  ChannelSnapshotModel,
  ContentItemModel,
  ContentSnapshotModel,
  SyncJobModel,
  TrackedChannelModel,
  type SocialPlatform,
} from '../models/index.js';
import { logSecurityEvent } from '../security/logger.js';

/**
 * Transactional MongoDB cascade deletion for guest-tracked channels.
 *
 * Ensures deleting a `TrackedChannel` and all of its child records
 * (`channelSnapshots`, `contentSnapshots`, `contentItems`, `syncJobs`)
 * succeeds atomically or rolls back completely — zero orphaned records.
 *
 * Strictly preserves ownership isolation:
 * - Scoped by `trackingOwnerHash` (never touches `connectedAccounts` or `privateSessions`).
 */

export interface CascadeDeleteResult {
  deleted: boolean;
  platform?: SocialPlatform;
}

export interface TransactionalDeleteDeps {
  startSession: () => Promise<{
    withTransaction: <T>(fn: () => Promise<T>) => Promise<T>;
    endSession: () => Promise<void>;
  }>;
  deleteChannel: (channelId: string, ownerHash: string, session: unknown) => Promise<{ id: string; platform: SocialPlatform } | null>;
  deleteChannelSnapshots: (trackedChannelId: string, session: unknown) => Promise<void>;
  deleteContentSnapshots: (trackedChannelId: string, session: unknown) => Promise<void>;
  deleteContentItems: (trackedChannelId: string, session: unknown) => Promise<void>;
  deleteSyncJobs: (trackedChannelId: string, session: unknown) => Promise<void>;
  writeAuditLog: (entry: { trackingOwnerHash: string; platform: SocialPlatform }, session: unknown) => Promise<void>;
}

const defaultMongooseDeps: TransactionalDeleteDeps = {
  startSession: async () => mongoose.startSession(),
  async deleteChannel(channelId, ownerHash, session) {
    const removed = await TrackedChannelModel.findOneAndDelete(
      { _id: channelId, trackingOwnerHash: ownerHash },
      { session: session as ClientSession }
    ).lean();
    if (!removed) return null;
    return { id: String(removed._id), platform: removed.platform };
  },
  async deleteChannelSnapshots(trackedChannelId, session) {
    await ChannelSnapshotModel.deleteMany({ trackedChannelId }, { session: session as ClientSession });
  },
  async deleteContentSnapshots(trackedChannelId, session) {
    await ContentSnapshotModel.deleteMany({ trackedChannelId }, { session: session as ClientSession });
  },
  async deleteContentItems(trackedChannelId, session) {
    await ContentItemModel.deleteMany({ trackedChannelId }, { session: session as ClientSession });
  },
  async deleteSyncJobs(trackedChannelId, session) {
    await SyncJobModel.deleteMany({ trackedChannelId }, { session: session as ClientSession });
  },
  async writeAuditLog(entry, session) {
    await AuditLogModel.create(
      [
        {
          trackingOwnerHash: entry.trackingOwnerHash,
          action: 'channel_track_removed',
          platform: entry.platform,
          outcome: 'success',
        },
      ],
      { session: session as ClientSession }
    );
  },
};

export async function deleteTrackedChannelAtomically(
  params: { channelId: string; ownerHash: string },
  deps: TransactionalDeleteDeps = defaultMongooseDeps
): Promise<CascadeDeleteResult> {
  const session = await deps.startSession();
  let outcome: CascadeDeleteResult = { deleted: false };

  try {
    await session.withTransaction(async () => {
      const removed = await deps.deleteChannel(params.channelId, params.ownerHash, session);
      if (!removed) {
        outcome = { deleted: false };
        return;
      }

      await Promise.all([
        deps.deleteChannelSnapshots(removed.id, session),
        deps.deleteContentSnapshots(removed.id, session),
        deps.deleteContentItems(removed.id, session),
        deps.deleteSyncJobs(removed.id, session),
      ]);

      await deps.writeAuditLog(
        { trackingOwnerHash: params.ownerHash, platform: removed.platform },
        session
      );

      outcome = { deleted: true, platform: removed.platform };
    });

    return outcome;
  } catch (err) {
    logSecurityEvent('error', 'transaction_rollback', {
      operation: 'delete_tracked_channel',
      errorName: err instanceof Error ? err.name : 'TransactionError',
    });
    throw err;
  } finally {
    await session.endSession().catch(() => undefined);
  }
}
