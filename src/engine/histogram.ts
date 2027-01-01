import {
  createEmptyLevelCounts,
  DEFAULT_HISTOGRAM_BUCKETS,
  type HistogramBucket,
  type MutableLevelCounts,
} from '../shared/types';
import type { LogIndexer } from './indexer';
import { levelFromCode } from './parsers/levels';

interface MutableHistogramBucket {
  readonly startMs: number;
  readonly endMs: number;
  total: number;
  readonly counts: MutableLevelCounts;
}

/**
 * Computes time-bucketed log volume and per-level counts for either the entire index
 * or a filtered subset of logical entry indices.
 * Handles empty timestamps, single timestamps, and unsorted timestamps cleanly.
 */
export function computeHistogram(
  indexer: LogIndexer,
  matchedIndices?: Uint32Array,
  bucketCount: number = DEFAULT_HISTOGRAM_BUCKETS,
): readonly HistogramBucket[] {
  const totalCandidates =
    matchedIndices !== undefined ? matchedIndices.length : indexer.getEntryCount();

  if (totalCandidates === 0) {
    return [];
  }

  // Pass 1: Determine exact [minMs, maxMs] across all timestamped entries (handles unsorted logs)
  let minMs = Number.POSITIVE_INFINITY;
  let maxMs = Number.NEGATIVE_INFINITY;
  let validCount = 0;

  for (let i = 0; i < totalCandidates; i += 1) {
    const entryIndex = matchedIndices !== undefined ? matchedIndices[i] : i;
    if (entryIndex === undefined) {
      continue;
    }
    const ts = indexer.getTimestampMs(entryIndex);
    if (Number.isFinite(ts)) {
      validCount += 1;
      if (ts < minMs) {
        minMs = ts;
      }
      if (ts > maxMs) {
        maxMs = ts;
      }
    }
  }

  if (validCount === 0) {
    return [];
  }

  // Single timestamp edge case: collapse into 1 exact bucket
  if (minMs === maxMs) {
    const counts = createEmptyLevelCounts();
    let total = 0;
    for (let i = 0; i < totalCandidates; i += 1) {
      const entryIndex = matchedIndices !== undefined ? matchedIndices[i] : i;
      if (entryIndex === undefined) {
        continue;
      }
      const ts = indexer.getTimestampMs(entryIndex);
      if (Number.isFinite(ts)) {
        counts[levelFromCode(indexer.getLevelCode(entryIndex))] += 1;
        total += 1;
      }
    }
    return [
      {
        startMs: minMs,
        endMs: maxMs,
        total,
        counts,
      },
    ];
  }

  const effectiveBuckets = Math.max(1, Math.floor(bucketCount));
  const span = maxMs - minMs;
  const bucketWidth = span / effectiveBuckets;

  const buckets: MutableHistogramBucket[] = [];
  for (let b = 0; b < effectiveBuckets; b += 1) {
    const startMs = minMs + b * bucketWidth;
    const endMs = b === effectiveBuckets - 1 ? maxMs : minMs + (b + 1) * bucketWidth;
    buckets.push({
      startMs,
      endMs,
      total: 0,
      counts: createEmptyLevelCounts(),
    });
  }

  // Pass 2: Distribute valid timestamped entries into buckets
  for (let i = 0; i < totalCandidates; i += 1) {
    const entryIndex = matchedIndices !== undefined ? matchedIndices[i] : i;
    if (entryIndex === undefined) {
      continue;
    }
    const ts = indexer.getTimestampMs(entryIndex);
    if (!Number.isFinite(ts)) {
      continue;
    }

    let bucketIndex = Math.floor((ts - minMs) / bucketWidth);
    if (bucketIndex < 0) {
      bucketIndex = 0;
    } else if (bucketIndex >= effectiveBuckets) {
      bucketIndex = effectiveBuckets - 1;
    }

    const bucket = buckets[bucketIndex];
    if (bucket !== undefined) {
      bucket.total += 1;
      bucket.counts[levelFromCode(indexer.getLevelCode(entryIndex))] += 1;
    }
  }

  return buckets;
}
