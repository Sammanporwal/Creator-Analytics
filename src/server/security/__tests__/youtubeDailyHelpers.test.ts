import assert from 'assert';
import {
  DERIVED_ENGAGEMENT_FORMULA,
  aggregateDailyToMonthly,
  aggregateDailyToWeekly,
  buildSafeCsv,
  computeChannelAverages,
  computeLikeCommentRatio,
  computePeriodComparison,
  computeTopVideos,
  formatPctDelta,
  identifyBestDay,
  neutralizeCsvCell,
  paginateRows,
  shortenVideoLabel,
  sliceLatestDailyPreview,
  sortDailyRows,
  sumDailyTotals,
  validateCustomDateRange,
  type DailyAnalyticsRowLike,
  type VideoStatisticsLike,
} from '../../../utils/youtubeAnalyticsHelpers.js';

function makeRow(date: string, views: number, subsGained = 5, subsLost = 1): DailyAnalyticsRowLike {
  return {
    date,
    views,
    estimatedMinutesWatched: views * 2,
    averageViewDurationSeconds: 120,
    likes: Math.round(views * 0.05),
    comments: 2,
    subscribersGained: subsGained,
    subscribersLost: subsLost,
  };
}

function makeVideo(
  videoId: string,
  viewCount: number | null,
  likeCount: number | null = 10,
  commentCount: number | null = 2
): VideoStatisticsLike {
  return {
    videoId,
    title: `Video ${videoId}`,
    publishedAt: '2025-06-01T00:00:00Z',
    thumbnailUrl: 'https://i.ytimg.com/vi/test/mq.jpg',
    durationSeconds: 300,
    viewCount,
    likeCount,
    commentCount,
  };
}

async function runTests() {
  let passed = 0;

  // 1. sliceLatestDailyPreview returns at most 5 newest-first records
  const twelveDays = Array.from({ length: 12 }, (_, i) =>
    makeRow(`2025-06-${String(i + 1).padStart(2, '0')}`, (i + 1) * 100)
  );
  const preview = sliceLatestDailyPreview(twelveDays);
  assert.strictEqual(preview.length, 5);
  assert.deepStrictEqual(
    preview.map((r) => r.date),
    ['2025-06-12', '2025-06-11', '2025-06-10', '2025-06-09', '2025-06-08']
  );
  assert.strictEqual(sliceLatestDailyPreview(twelveDays.slice(0, 2)).length, 2);
  assert.deepStrictEqual(sliceLatestDailyPreview([]), []);
  passed++;

  // 2. sortDailyRows supports date, views, netSubscribers, asc/desc
  const unsorted = [
    makeRow('2025-06-01', 500, 2, 5), // net -3
    makeRow('2025-06-03', 100, 10, 1), // net +9
    makeRow('2025-06-02', 900, 3, 3), // net 0
  ];
  assert.deepStrictEqual(
    sortDailyRows(unsorted, 'views', 'desc').map((r) => r.date),
    ['2025-06-02', '2025-06-01', '2025-06-03']
  );
  assert.deepStrictEqual(
    sortDailyRows(unsorted, 'date', 'asc').map((r) => r.date),
    ['2025-06-01', '2025-06-02', '2025-06-03']
  );
  assert.deepStrictEqual(
    sortDailyRows(unsorted, 'netSubscribers', 'desc').map((r) => r.date),
    ['2025-06-03', '2025-06-02', '2025-06-01']
  );
  passed++;

  // 3. paginateRows clamps page bounds and handles empty lists
  const page1 = paginateRows(twelveDays, 1, 5);
  assert.strictEqual(page1.totalPages, 3);
  assert.strictEqual(page1.startIndex, 1);
  assert.strictEqual(page1.endIndex, 5);
  assert.strictEqual(page1.items.length, 5);

  const pageOutOfBounds = paginateRows(twelveDays, 99, 5);
  assert.strictEqual(pageOutOfBounds.page, 3);
  assert.strictEqual(pageOutOfBounds.startIndex, 11);
  assert.strictEqual(pageOutOfBounds.endIndex, 12);
  assert.strictEqual(pageOutOfBounds.items.length, 2);

  const emptyPage = paginateRows([], 1, 15);
  assert.strictEqual(emptyPage.totalPages, 1);
  assert.strictEqual(emptyPage.startIndex, 0);
  assert.strictEqual(emptyPage.endIndex, 0);
  assert.strictEqual(emptyPage.items.length, 0);
  passed++;

  // 4. computePeriodComparison handles positive/negative changes and zero/null denominators safely
  const curr = sumDailyTotals([makeRow('2025-06-08', 150, 8, 2)]);
  const prev = sumDailyTotals([makeRow('2025-06-01', 100, 5, 3)]);
  const comp = computePeriodComparison(curr, prev);
  assert.strictEqual(comp.views.delta, 50);
  assert.strictEqual(comp.views.pctChange, 50.0);
  assert.strictEqual(comp.netSubscribers.current, 6);
  assert.strictEqual(comp.netSubscribers.previous, 2);
  assert.strictEqual(comp.netSubscribers.delta, 4);
  assert.strictEqual(comp.netSubscribers.pctChange, null, 'Net subscriber pctChange must remain null');

  const zeroPrev = computePeriodComparison(curr, {
    views: 0,
    estimatedMinutesWatched: 0,
    likes: 0,
    comments: 0,
    subscribersGained: 0,
    subscribersLost: 0,
  });
  assert.strictEqual(zeroPrev.views.pctChange, null, 'Zero denominator must return null pctChange');

  const noPrev = computePeriodComparison(curr, null);
  assert.strictEqual(noPrev.views.delta, null);
  assert.strictEqual(noPrev.views.pctChange, null);
  passed++;

  // 5. computeTopVideos ranks strictly by non-null cumulative viewCount
  const ranked = computeTopVideos(
    [makeVideo('a', 100), makeVideo('b', null), makeVideo('c', 950), makeVideo('d', 400)],
    2
  );
  assert.deepStrictEqual(
    ranked.map((v) => v.videoId),
    ['c', 'd']
  );
  passed++;

  // 6. computeLikeCommentRatio documents formula and rejects missing/zero denominators
  const ratio = computeLikeCommentRatio(50, 10, 1000);
  assert.ok(ratio);
  assert.strictEqual(ratio.ratioPct, 6);
  assert.strictEqual(ratio.formula, DERIVED_ENGAGEMENT_FORMULA);
  assert.strictEqual(computeLikeCommentRatio(null, 10, 1000), null);
  assert.strictEqual(computeLikeCommentRatio(50, null, 1000), null);
  assert.strictEqual(computeLikeCommentRatio(50, 10, 0), null);
  assert.strictEqual(computeLikeCommentRatio(-1, 10, 1000), null);
  assert.strictEqual(formatPctDelta(12.34), '+12.3%');
  assert.strictEqual(formatPctDelta(-5), '-5.0%');
  assert.strictEqual(formatPctDelta(null), null);
  assert.strictEqual(shortenVideoLabel('A very long video title exceeding limit', 16), 'A very long vid…');
  passed++;

  // 7. aggregateDailyToWeekly groups Monday-aligned weeks without fabricating missing days
  const weeklyRows = [
    makeRow('2025-06-01', 100, 2, 0), // Sunday -> week of 2025-05-26
    makeRow('2025-06-02', 200, 4, 1), // Monday -> week of 2025-06-02
    makeRow('2025-06-04', 300, 6, 1), // Wednesday -> week of 2025-06-02
  ];
  const weekly = aggregateDailyToWeekly(weeklyRows);
  assert.strictEqual(weekly.length, 2);
  assert.strictEqual(weekly[0].bucketKey, '2025-05-26');
  assert.strictEqual(weekly[0].daysIncluded, 1);
  assert.strictEqual(weekly[0].views, 100);
  assert.strictEqual(weekly[1].bucketKey, '2025-06-02');
  assert.strictEqual(weekly[1].daysIncluded, 2);
  assert.strictEqual(weekly[1].views, 500);
  assert.strictEqual(weekly[1].netSubscribers, 8);
  passed++;

  // 8. aggregateDailyToMonthly groups by YYYY-MM
  const monthly = aggregateDailyToMonthly([
    makeRow('2025-05-30', 120),
    makeRow('2025-05-31', 80),
    makeRow('2025-06-01', 400),
  ]);
  assert.strictEqual(monthly.length, 2);
  assert.strictEqual(monthly[0].bucketKey, '2025-05');
  assert.strictEqual(monthly[0].views, 200);
  assert.strictEqual(monthly[0].daysIncluded, 2);
  assert.strictEqual(monthly[1].bucketKey, '2025-06');
  assert.strictEqual(monthly[1].views, 400);
  passed++;

  // 9. computeChannelAverages & identifyBestDay
  const avgs = computeChannelAverages(weeklyRows, [makeVideo('v1', 200), makeVideo('v2', null), makeVideo('v3', 400)]);
  assert.strictEqual(avgs.avgDailyViews, 200);
  assert.strictEqual(avgs.avgViewsPerLoadedVideo, 300);
  assert.strictEqual(avgs.videosEvaluated, 2);
  assert.strictEqual(identifyBestDay(weeklyRows)?.date, '2025-06-04');
  assert.strictEqual(identifyBestDay([]), null);
  passed++;

  // 10. validateCustomDateRange & formula-safe CSV helpers
  const validRange = validateCustomDateRange('2025-06-01', '2025-06-10');
  assert.strictEqual(validRange.valid, true);
  if (validRange.valid) {
    assert.strictEqual(validRange.days, 10);
  }
  assert.strictEqual(validateCustomDateRange('2025-06-10', '2025-06-01').valid, false);
  assert.strictEqual(validateCustomDateRange('2024-01-01', '2025-06-01').valid, false);
  assert.strictEqual(validateCustomDateRange('bad', '2025-06-01').valid, false);
  assert.strictEqual(neutralizeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.strictEqual(buildSafeCsv(['Date', 'Note'], [['2025-06-01', '+danger']]), "Date,Note\r\n2025-06-01,'+danger");
  passed++;

  console.log(`PASS | YOUTUBE_DAILY_HELPERS_SUITE | ${passed}/${passed} checks passed`);
}

runTests().catch((err) => {
  console.error('FAIL | YOUTUBE_DAILY_HELPERS_SUITE', err);
  process.exit(1);
});
