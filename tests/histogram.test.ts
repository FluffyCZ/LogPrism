import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeHistogram } from '../src/engine/histogram';
import { LogIndexer } from '../src/engine/indexer';
import { executeFilter } from '../src/engine/query';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sampleFixturePath = path.join(currentDir, 'fixtures', 'sample.log');

describe('computeHistogram', () => {
  it('aggregates entries into requested buckets with exact total and per-level counts', async () => {
    const indexer = new LogIndexer(sampleFixturePath);
    await indexer.index();

    const buckets = computeHistogram(indexer, undefined, 10);
    expect(buckets).toHaveLength(10);

    const totalAcrossBuckets = buckets.reduce((sum, bucket) => sum + bucket.total, 0);
    expect(totalAcrossBuckets).toBe(55);

    const errorsAcrossBuckets = buckets.reduce((sum, bucket) => sum + bucket.counts.error, 0);
    expect(errorsAcrossBuckets).toBe(3);

    expect(buckets[0]?.startMs).toBe(Date.parse('2026-01-15T08:00:00.001Z'));
    expect(buckets[buckets.length - 1]?.endMs).toBe(Date.parse('2026-01-15T08:00:19.250Z'));

    // Filtered subset histogram
    const filtered = await executeFilter(indexer, { levels: ['error', 'fatal'] });
    const filteredBuckets = computeHistogram(indexer, filtered.matchedIndices, 5);
    expect(filteredBuckets).toHaveLength(5);
    expect(filteredBuckets.reduce((sum, bucket) => sum + bucket.total, 0)).toBe(4);
  });

  it('handles zero timestamps, single timestamp, and unsorted timestamps cleanly', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'logprism-hist-test-'));
    try {
      // 1. Zero timestamps
      const noTsPath = path.join(tempDir, 'no-ts.log');
      await writeFile(noTsPath, 'INFO first\nERROR second\n', 'utf8');
      const noTsIndexer = new LogIndexer(noTsPath);
      await noTsIndexer.index();
      expect(computeHistogram(noTsIndexer, undefined, 20)).toEqual([]);

      // 2. Single identical timestamp
      const singleTsPath = path.join(tempDir, 'single-ts.log');
      await writeFile(
        singleTsPath,
        ['2026-01-15T08:00:00.000Z INFO a', '2026-01-15T08:00:00.000Z ERROR b'].join('\n'),
        'utf8',
      );
      const singleTsIndexer = new LogIndexer(singleTsPath);
      await singleTsIndexer.index();
      const singleBuckets = computeHistogram(singleTsIndexer, undefined, 20);
      expect(singleBuckets).toHaveLength(1);
      expect(singleBuckets[0]).toMatchObject({
        startMs: Date.parse('2026-01-15T08:00:00.000Z'),
        endMs: Date.parse('2026-01-15T08:00:00.000Z'),
        total: 2,
      });
      expect(singleBuckets[0]?.counts.info).toBe(1);
      expect(singleBuckets[0]?.counts.error).toBe(1);

      // 3. Unsorted timestamps
      const unsortedPath = path.join(tempDir, 'unsorted.log');
      await writeFile(
        unsortedPath,
        [
          '2026-01-15T08:00:10.000Z INFO middle',
          '2026-01-15T08:00:00.000Z WARN earliest',
          '2026-01-15T08:00:20.000Z ERROR latest',
          'Line without timestamp',
        ].join('\n'),
        'utf8',
      );
      const unsortedIndexer = new LogIndexer(unsortedPath);
      await unsortedIndexer.index();
      const unsortedBuckets = computeHistogram(unsortedIndexer, undefined, 4);
      expect(unsortedBuckets).toHaveLength(4);
      expect(unsortedBuckets[0]?.startMs).toBe(Date.parse('2026-01-15T08:00:00.000Z'));
      expect(unsortedBuckets[3]?.endMs).toBe(Date.parse('2026-01-15T08:00:20.000Z'));
      expect(unsortedBuckets.reduce((sum, b) => sum + b.total, 0)).toBe(3);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
