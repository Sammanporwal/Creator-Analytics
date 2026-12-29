import assert from 'assert';
import {
  YOUTUBE_REALTIME_LIMITATION_NOTE,
  YouTubeApiError,
  buildPreviousUtcDateRange,
  fetchAuthenticatedYouTubeChannel,
  fetchLatestYouTubeChannelSnapshot,
  fetchUploadsPlaylistVideoIds,
  fetchYouTubeChannelAnalytics,
  fetchYouTubeVideosBatch,
  parseIso8601DurationSeconds,
  type LatestYouTubeChannelSnapshot,
  type YouTubeDailyAnalyticsReport,
} from '../../services/youtubeAnalyticsService.js';
import {
  DAILY_REPORT_TTL_MS,
  LATEST_SNAPSHOT_TTL_MS,
  MANUAL_REFRESH_COOLDOWN_MS,
  YouTubeSnapshotCache,
} from '../../services/youtubeSnapshotCache.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSnapshot(
  fetchedAt: string,
  channelViews: number,
  videoViews: number,
  videoLikes: number | null = 100,
  videoComments: number | null = 10
): LatestYouTubeChannelSnapshot {
  return {
    fetchedAt,
    channel: {
      channelId: 'UCtestchannel123',
      title: 'Test Creator',
      customUrl: '@testcreator',
      thumbnailUrl: 'https://yt3.ggpht.com/thumb.jpg',
      publishedAt: '2022-01-01T00:00:00Z',
      hiddenSubscriberCount: false,
      uploadsPlaylistId: 'UUtestchannel123',
      statistics: {
        viewCount: channelViews,
        subscriberCount: 5000,
        videoCount: 12,
      },
    },
    videos: [
      {
        videoId: 'vid_aaaa1111',
        title: 'First Video',
        publishedAt: '2025-05-01T12:00:00Z',
        thumbnailUrl: 'https://i.ytimg.com/vi/vid_aaaa1111/mqdefault.jpg',
        durationIso: 'PT10M15S',
        durationSeconds: 615,
        privacyStatus: 'public',
        viewCount: videoViews,
        likeCount: videoLikes,
        commentCount: videoComments,
        observedChanges: null,
      },
    ],
    pagination: {
      requestedLimit: 25,
      discoveredCount: 1,
      returnedCount: 1,
      pagesFetched: 1,
      hasMore: false,
    },
    realtimeLimitationNote: YOUTUBE_REALTIME_LIMITATION_NOTE,
  };
}

function makeDailyReport(fetchedAt: string, views: number): YouTubeDailyAnalyticsReport {
  return {
    startDate: '2025-05-01',
    endDate: '2025-05-07',
    earliestReturnedDate: '2025-05-01',
    latestReturnedDate: '2025-05-01',
    requestedDays: 7,
    returnedDays: 1,
    missingDays: 6,
    reportingTimezone: 'America/Los_Angeles',
    reportingDelayNote: 'Delayed 24–72 hours.',
    fetchedAt,
    metricsAvailable: true,
    rows: [
      {
        date: '2025-05-01',
        views,
        estimatedMinutesWatched: 120,
        averageViewDurationSeconds: 180,
        likes: 12,
        comments: 3,
        subscribersGained: 4,
        subscribersLost: 1,
      },
    ],
  };
}

async function runTests() {
  let passed = 0;

  // 1. channels.list requests contentDetails and parses uploadsPlaylistId safely
  const ch = await fetchAuthenticatedYouTubeChannel('ya29.secret_tok_123', async (url) => {
    const u = new URL(String(url));
    assert.strictEqual(u.searchParams.get('mine'), 'true');
    assert.ok(u.searchParams.get('part')?.includes('contentDetails'));
    assert.ok(u.searchParams.get('part')?.includes('statistics'));
    assert.ok(u.searchParams.get('part')?.includes('snippet'));
    return jsonResponse({
      items: [
        {
          id: 'UCabc123456',
          snippet: {
            title: 'Hybrid Studio',
            customUrl: '@hybridstudio',
            thumbnails: { medium: { url: 'https://yt3.ggpht.com/avatar.jpg' } },
          },
          contentDetails: {
            relatedPlaylists: {
              uploads: 'UUabc123456',
            },
          },
          statistics: {
            viewCount: '98765',
            subscriberCount: '4321',
            videoCount: '27',
            hiddenSubscriberCount: false,
          },
        },
      ],
    });
  });
  assert.strictEqual(ch.uploadsPlaylistId, 'UUabc123456');
  assert.strictEqual(ch.statistics.viewCount, 98765);
  assert.strictEqual(ch.statistics.subscriberCount, 4321);
  passed++;

  // 2. ISO 8601 duration parsing
  assert.strictEqual(parseIso8601DurationSeconds('PT15S'), 15);
  assert.strictEqual(parseIso8601DurationSeconds('PT10M5S'), 605);
  assert.strictEqual(parseIso8601DurationSeconds('PT1H2M3S'), 3723);
  assert.strictEqual(parseIso8601DurationSeconds('P1DT2H'), 93600);
  assert.strictEqual(parseIso8601DurationSeconds('PT'), null);
  assert.strictEqual(parseIso8601DurationSeconds('INVALID'), null);
  assert.strictEqual(parseIso8601DurationSeconds(undefined), null);
  passed++;

  // 3. playlistItems.list pagination, deduplication, and looping nextPageToken guard
  let pageCall = 0;
  const paged = await fetchUploadsPlaylistVideoIds(
    'ya29.tok',
    'UUabc123456',
    { maxVideos: 4, maxPages: 2 },
    async (url) => {
      pageCall += 1;
      const u = new URL(String(url));
      if (pageCall === 1) {
        assert.strictEqual(u.searchParams.get('pageToken'), null);
        return jsonResponse({
          nextPageToken: 'PAGE_2_TOK',
          items: [
            { contentDetails: { videoId: 'vid_000001' } },
            { contentDetails: { videoId: 'vid_000002' } },
            { contentDetails: { videoId: 'vid_000001' } }, // duplicate
          ],
        });
      }
      assert.strictEqual(u.searchParams.get('pageToken'), 'PAGE_2_TOK');
      return jsonResponse({
        nextPageToken: 'PAGE_3_TOK',
        items: [
          { contentDetails: { videoId: 'vid_000003' } },
          { contentDetails: { videoId: 'vid_000004' } },
        ],
      });
    }
  );
  assert.strictEqual(paged.pagesFetched, 2);
  assert.deepStrictEqual(paged.videoIds, ['vid_000001', 'vid_000002', 'vid_000003', 'vid_000004']);
  assert.strictEqual(paged.hasMore, true);

  // Looping page token stops immediately
  let loopCalls = 0;
  const loopRes = await fetchUploadsPlaylistVideoIds(
    'ya29.tok',
    'UUabc123456',
    { maxVideos: 10, maxPages: 2 },
    async () => {
      loopCalls += 1;
      return jsonResponse({
        nextPageToken: 'SAME_TOKEN',
        items: [{ contentDetails: { videoId: `vid_loop_${loopCalls}` } }],
      });
    }
  );
  assert.strictEqual(loopCalls, 2);
  assert.strictEqual(loopRes.hasMore, false);
  passed++;

  // 4. videos.list batches >50 IDs in chunks <=50, handles disabled comments & non-HTTPS thumbs
  const sixtyIds = Array.from({ length: 60 }, (_, i) => `video_${String(i).padStart(4, '0')}`);
  const batchSizes: number[] = [];
  const videos = await fetchYouTubeVideosBatch('ya29.tok', sixtyIds, async (url) => {
    const u = new URL(String(url));
    assert.strictEqual(u.searchParams.get('part'), 'statistics,snippet,contentDetails,status');
    const ids = (u.searchParams.get('id') || '').split(',').filter(Boolean);
    batchSizes.push(ids.length);
    return jsonResponse({
      items: ids.slice(0, 2).map((id, idx) => ({
        id,
        snippet: {
          title: `Title ${id}`,
          publishedAt: idx === 0 ? '2025-05-01T00:00:00Z' : '2025-05-10T00:00:00Z',
          thumbnails: {
            medium: {
              url: idx === 0 ? 'http://insecure.example.com/a.jpg' : `https://i.ytimg.com/vi/${id}/mq.jpg`,
            },
          },
        },
        contentDetails: { duration: 'PT4M30S' },
        status: { privacyStatus: 'public' },
        statistics: {
          viewCount: '1234',
          likeCount: '56',
          // commentCount omitted => disabled comments must stay null
        },
      })),
    });
  });
  assert.deepStrictEqual(batchSizes, [50, 10], 'videos.list must batch at <=50 IDs per request');
  assert.strictEqual(videos.length, 4);
  // Sorted newest-first
  assert.strictEqual(videos[0].publishedAt, '2025-05-10T00:00:00Z');
  assert.strictEqual(videos[0].commentCount, null, 'Missing commentCount must remain null');
  assert.strictEqual(videos[0].durationSeconds, 270);
  assert.strictEqual(videos[0].privacyStatus, 'public');
  const insecureThumbVideo = videos.find((v) => v.publishedAt === '2025-05-01T00:00:00Z')!;
  assert.strictEqual(insecureThumbVideo.thumbnailUrl, null, 'Non-HTTPS thumbnails must be rejected');
  passed++;

  // 5. Full hybrid snapshot orchestration never leaks access token
  const secretToken = 'ya29.ULTRA_SECRET_DO_NOT_LEAK_TOKEN';
  const fullSnapshot = await fetchLatestYouTubeChannelSnapshot(
    secretToken,
    { maxVideos: 2 },
    async (url) => {
      const s = String(url);
      if (s.includes('/channels?')) {
        return jsonResponse({
          items: [
            {
              id: 'UCfulltest',
              snippet: { title: 'Full Channel' },
              contentDetails: { relatedPlaylists: { uploads: 'UUfulltest' } },
              statistics: { viewCount: '500', subscriberCount: '20', videoCount: '1' },
            },
          ],
        });
      }
      if (s.includes('/playlistItems?')) {
        return jsonResponse({
          items: [{ contentDetails: { videoId: 'vid_full_1' } }],
        });
      }
      return jsonResponse({
        items: [
          {
            id: 'vid_full_1',
            snippet: { title: 'Full Video', publishedAt: '2025-05-12T00:00:00Z' },
            contentDetails: { duration: 'PT2M0S' },
            statistics: { viewCount: '500', likeCount: '25', commentCount: '3' },
          },
        ],
      });
    }
  );
  assert.strictEqual(fullSnapshot.videos.length, 1);
  assert.strictEqual(fullSnapshot.realtimeLimitationNote.includes('60-minute'), true);
  assert.strictEqual(JSON.stringify(fullSnapshot).includes(secretToken), false);
  passed++;

  // 6. Caching, TTL hit/expiry, manual refresh cooldown throttling, and observed counter changes
  let clock = Date.parse('2025-06-01T10:00:00Z');
  const cache = new YouTubeSnapshotCache({ nowFn: () => clock });
  let upstreamCalls = 0;

  const first = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25 },
    async () => {
      upstreamCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 1000, 200, 20, 5);
    }
  );
  assert.strictEqual(first.cacheStatus, 'fresh');
  assert.strictEqual(first.stale, false);
  assert.strictEqual(first.channelObservedChanges, null);
  assert.strictEqual(first.snapshot.videos[0].observedChanges, null);
  assert.strictEqual(upstreamCalls, 1);

  // Within TTL -> cache hit, zero upstream calls
  clock += 30_000;
  const hit = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25 },
    async () => {
      upstreamCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 9999, 9999);
    }
  );
  assert.strictEqual(hit.cacheStatus, 'cache_hit');
  assert.strictEqual(hit.snapshot.channel.statistics.viewCount, 1000);
  assert.strictEqual(upstreamCalls, 1);

  // Manual refresh inside 60s cooldown -> throttled, zero upstream calls
  const throttled = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25, forceRefresh: true },
    async () => {
      upstreamCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 9999, 9999);
    }
  );
  assert.strictEqual(throttled.cacheStatus, 'throttled');
  assert.strictEqual(throttled.throttled, true);
  assert.strictEqual(throttled.retryAfterSeconds, 30);
  assert.strictEqual(upstreamCalls, 1);

  // Manual refresh AFTER cooldown -> fetches fresh snapshot and computes observed counter changes
  clock += MANUAL_REFRESH_COOLDOWN_MS;
  const refreshed = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25, forceRefresh: true },
    async () => {
      upstreamCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 1075, 240, 25, null);
    }
  );
  assert.strictEqual(refreshed.cacheStatus, 'fresh');
  assert.strictEqual(upstreamCalls, 2);
  assert.strictEqual(refreshed.channelObservedChanges?.viewDelta, 75);
  assert.strictEqual(refreshed.snapshot.videos[0].observedChanges?.viewDelta, 40);
  assert.strictEqual(refreshed.snapshot.videos[0].observedChanges?.likeDelta, 5);
  assert.strictEqual(refreshed.snapshot.videos[0].observedChanges?.commentDelta, null);

  // TTL expires -> fetches fresh snapshot automatically
  const beforeExpiryFetchedAt = refreshed.snapshot.fetchedAt;
  clock += LATEST_SNAPSHOT_TTL_MS + 1000;
  const expiredRefetch = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25 },
    async () => {
      upstreamCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 1200, 300);
    }
  );
  assert.strictEqual(expiredRefetch.cacheStatus, 'fresh');
  assert.strictEqual(expiredRefetch.previousFetchedAt, beforeExpiryFetchedAt);
  assert.strictEqual(upstreamCalls, 3);
  passed++;

  // 7. Quota error returns stale fallback preserving ORIGINAL fetchedAt; auth errors NEVER masked
  const originalFetchedAt = expiredRefetch.snapshot.fetchedAt;
  clock += MANUAL_REFRESH_COOLDOWN_MS + 1000;
  const staleOnQuota = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25, forceRefresh: true },
    async () => {
      throw new YouTubeApiError('quota_exceeded', 'YouTube API quota limit reached.', 429);
    }
  );
  assert.strictEqual(staleOnQuota.cacheStatus, 'stale_fallback');
  assert.strictEqual(staleOnQuota.stale, true);
  assert.strictEqual(staleOnQuota.snapshot.fetchedAt, originalFetchedAt, 'Stale timestamp must never be overwritten');
  assert.strictEqual(staleOnQuota.refreshError?.code, 'quota_exceeded');

  // Quota error with NO cached entry propagates
  await assert.rejects(
    () =>
      cache.getOrFetchLatest(
        { sessionOwnerId: 'own_new', accountId: 'acc_new', maxVideos: 25 },
        async () => {
          throw new YouTubeApiError('quota_exceeded', 'Quota exceeded', 429);
        }
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'quota_exceeded'
  );

  // Authorization failure MUST propagate even when cache exists
  await assert.rejects(
    () =>
      cache.getOrFetchLatest(
        { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25, forceRefresh: true },
        async () => {
          throw new YouTubeApiError('token_expired', 'Token expired', 401);
        }
      ),
    (err: unknown) => err instanceof YouTubeApiError && err.code === 'token_expired'
  );
  passed++;

  // 8. Owner cache isolation & disconnect invalidation
  let bobCalls = 0;
  const bobSnap = await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_bob', accountId: 'acc_1', maxVideos: 25 },
    async () => {
      bobCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 42, 7);
    }
  );
  assert.strictEqual(bobCalls, 1, 'Different sessionOwnerId must not share cache entries');
  assert.strictEqual(bobSnap.snapshot.channel.statistics.viewCount, 42);

  cache.invalidateAccount('own_alice');
  let aliceAfterDisconnectCalls = 0;
  await cache.getOrFetchLatest(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', maxVideos: 25 },
    async () => {
      aliceAfterDisconnectCalls += 1;
      return makeSnapshot(new Date(clock).toISOString(), 1, 1);
    }
  );
  assert.strictEqual(aliceAfterDisconnectCalls, 1, 'Invalidated owner cache must refetch');
  passed++;

  // 9. Daily analytics report cache hit, TTL expiry, and stale-on-quota fallback
  let dailyCalls = 0;
  const d1 = await cache.getOrFetchDaily(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', startDate: '2025-05-01', endDate: '2025-05-07' },
    async () => {
      dailyCalls += 1;
      return makeDailyReport(new Date(clock).toISOString(), 500);
    }
  );
  assert.strictEqual(d1.cacheStatus, 'fresh');
  assert.strictEqual(dailyCalls, 1);

  const dHit = await cache.getOrFetchDaily(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', startDate: '2025-05-01', endDate: '2025-05-07' },
    async () => {
      dailyCalls += 1;
      return makeDailyReport(new Date(clock).toISOString(), 999);
    }
  );
  assert.strictEqual(dHit.cacheStatus, 'cache_hit');
  assert.strictEqual(dailyCalls, 1);

  clock += DAILY_REPORT_TTL_MS + 1000;
  const dStale = await cache.getOrFetchDaily(
    { sessionOwnerId: 'own_alice', accountId: 'acc_1', startDate: '2025-05-01', endDate: '2025-05-07' },
    async () => {
      throw new YouTubeApiError('quota_exceeded', 'Quota hit', 429);
    }
  );
  assert.strictEqual(dStale.cacheStatus, 'stale_fallback');
  assert.strictEqual(dStale.stale, true);
  assert.strictEqual(dStale.report.fetchedAt, d1.report.fetchedAt);
  passed++;

  // 10. buildPreviousUtcDateRange and earliest/latestReturnedDate from finalized daily report
  const prev7 = buildPreviousUtcDateRange('2025-05-08', '2025-05-14');
  assert.deepStrictEqual(prev7, { startDate: '2025-05-01', endDate: '2025-05-07' });

  const prev28 = buildPreviousUtcDateRange('2025-05-01', '2025-05-28');
  assert.deepStrictEqual(prev28, { startDate: '2025-04-03', endDate: '2025-04-30' });

  const parsedDaily = await fetchYouTubeChannelAnalytics(
    'ya29.tok',
    { startDate: '2025-05-01', endDate: '2025-05-07' },
    async () =>
      jsonResponse({
        columnHeaders: [
          { name: 'day' },
          { name: 'views' },
          { name: 'estimatedMinutesWatched' },
          { name: 'averageViewDuration' },
          { name: 'likes' },
          { name: 'comments' },
          { name: 'subscribersGained' },
          { name: 'subscribersLost' },
        ],
        rows: [
          ['2025-05-04', 200, 300, 90, 15, 2, 5, 1],
          ['2025-05-02', 120, 180, 90, 8, 1, 2, 0],
        ],
      })
  );
  assert.strictEqual(parsedDaily.earliestReturnedDate, '2025-05-02');
  assert.strictEqual(parsedDaily.latestReturnedDate, '2025-05-04');
  assert.strictEqual(parsedDaily.returnedDays, 2);
  assert.strictEqual(parsedDaily.missingDays, 5);
  passed++;

  console.log(`PASS | YOUTUBE_HYBRID_UNIT_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | YOUTUBE_HYBRID_UNIT_SUITE', err);
  process.exit(1);
});
