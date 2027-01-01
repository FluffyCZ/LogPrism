import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LogIndexer } from '../src/engine/indexer';
import { executeFilter, hydrateMatchedWindow } from '../src/engine/query';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(currentDir, 'fixtures');

describe('query and filter engine', () => {
  it('filters by levels and timeRange purely from typed arrays', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'sample.log'));
    await indexer.index();

    const errorAndFatal = await executeFilter(indexer, {
      levels: ['error', 'fatal'],
    });
    expect(errorAndFatal.regexError).toBeUndefined();
    expect(errorAndFatal.matchedIndices.length).toBe(4);
    expect(errorAndFatal.levelCounts.error).toBe(3);
    expect(errorAndFatal.levelCounts.fatal).toBe(1);
    expect(errorAndFatal.levelCounts.info).toBe(0);

    // Empty levels allow-list yields 0 matches
    const none = await executeFilter(indexer, { levels: [] });
    expect(none.matchedIndices.length).toBe(0);

    // Time range filtering (inclusive)
    const startMs = Date.parse('2026-01-15T08:00:16.000Z');
    const endMs = Date.parse('2026-01-15T08:00:17.500Z');
    const ranged = await executeFilter(indexer, {
      timeRange: { startMs, endMs },
    });
    expect(ranged.matchedIndices.length).toBe(4);
    for (const idx of ranged.matchedIndices) {
      const ts = indexer.getTimestampMs(idx);
      expect(ts).toBeGreaterThanOrEqual(startMs);
      expect(ts).toBeLessThanOrEqual(endMs);
    }
  });

  it('supports plain text search, case-sensitive search, regex search, and reports invalid regex gracefully', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'multiline-stacktrace.log'));
    await indexer.index();

    // Matches text inside a folded stack trace body
    const stackMatch = await executeFilter(indexer, {
      search: { text: 'SocketTimeoutException', isRegex: false, caseSensitive: true },
    });
    expect(Array.from(stackMatch.matchedIndices)).toEqual([2]);

    // Case-sensitive mismatch vs case-insensitive match
    const csMiss = await executeFilter(indexer, {
      search: { text: 'sockettimeoutexception', isRegex: false, caseSensitive: true },
    });
    expect(csMiss.matchedIndices.length).toBe(0);

    const ciHit = await executeFilter(indexer, {
      search: { text: 'sockettimeoutexception', isRegex: false, caseSensitive: false },
    });
    expect(Array.from(ciHit.matchedIndices)).toEqual([2]);

    // Regex search
    const regexHit = await executeFilter(indexer, {
      search: { text: 'batch\\.py|router\\.ts', isRegex: true, caseSensitive: false },
    });
    expect(Array.from(regexHit.matchedIndices)).toEqual([1, 3]);

    // Invalid regex does not throw; returns regexError and empty matches
    const invalidRegex = await executeFilter(indexer, {
      search: { text: '[unclosed(', isRegex: true, caseSensitive: false },
    });
    expect(invalidRegex.matchedIndices.length).toBe(0);
    expect(invalidRegex.regexError).toBeDefined();
    expect(invalidRegex.regexError?.length).toBeGreaterThan(0);
  });

  it('supports key:value structured fieldFilters across JSONL (including nested dot-paths), logfmt, and embedded JSON', async () => {
    const jsonIndexer = new LogIndexer(path.join(fixturesDir, 'jsonl.jsonl'));
    await jsonIndexer.index();

    const nestedMatch = await executeFilter(jsonIndexer, {
      fieldFilters: [
        { key: 'user.tier', value: 'pro' },
        { key: 'err.code', value: 'E_TIMEOUT' },
      ],
    });
    expect(Array.from(nestedMatch.matchedIndices)).toEqual([4]);

    const logfmtIndexer = new LogIndexer(path.join(fixturesDir, 'logfmt.log'));
    await logfmtIndexer.index();

    const logfmtMatch = await executeFilter(logfmtIndexer, {
      fieldFilters: [{ key: 'service', value: 'storage' }],
    });
    expect(Array.from(logfmtMatch.matchedIndices)).toEqual([3, 4]);

    const mixedIndexer = new LogIndexer(path.join(fixturesDir, 'mixed-messy.log'));
    await mixedIndexer.index();

    // Matches embedded JSON in plaintext AND folded multiline JSON
    const embeddedMatch = await executeFilter(mixedIndexer, {
      fieldFilters: [{ key: 'status', value: '200' }],
    });
    expect(Array.from(embeddedMatch.matchedIndices)).toEqual([2]);

    const multilineJsonMatch = await executeFilter(mixedIndexer, {
      fieldFilters: [{ key: 'actor', value: 'user_007' }],
    });
    expect(Array.from(multilineJsonMatch.matchedIndices)).toEqual([8]);
  });

  it('computes accurate deltaMs across scrolled virtual windows of matched entries', async () => {
    const indexer = new LogIndexer(path.join(fixturesDir, 'multiline-stacktrace.log'));
    await indexer.index();

    const all = await executeFilter(indexer, {});
    // Window starting at index 2 should compute deltaMs from matched index 1 (10:00:01.200 -> 10:00:02.500 = 1300 ms)
    const window = await hydrateMatchedWindow(indexer, all.matchedIndices, 2, 2);
    expect(window).toHaveLength(2);
    expect(window[0]?.entryIndex).toBe(2);
    expect(window[0]?.deltaMs).toBe(1300);
    expect(window[1]?.entryIndex).toBe(3);
    expect(window[1]?.deltaMs).toBe(1300);

    // First entry has null deltaMs
    const firstWindow = await hydrateMatchedWindow(indexer, all.matchedIndices, 0, 2);
    expect(firstWindow[0]?.deltaMs).toBeNull();
    expect(firstWindow[1]?.deltaMs).toBe(1200);
  });
});
