import {
  createEmptyLevelCounts,
  type FieldFilter,
  type FilterQuery,
  type LevelCounts,
  type LogEntry,
} from '../shared/types';
import type { LogIndexer } from './indexer';
import { extractStructuredFields } from './parsers/index';
import { isPlainObject } from './parsers/jsonl';
import { codeFromLevel, levelFromCode } from './parsers/levels';

const TEXT_SCAN_BATCH_SIZE = 512;

export interface FilterExecutionResult {
  readonly matchedIndices: Uint32Array;
  readonly levelCounts: LevelCounts;
  readonly regexError?: string;
}

function buildAllowedLevelMask(query: FilterQuery): number {
  if (query.levels === undefined) {
    // Allow all 7 log levels (bits 0..6)
    return 0x7f;
  }
  let mask = 0;
  for (const level of query.levels) {
    mask |= 1 << codeFromLevel(level);
  }
  return mask;
}

function lookupFieldValue(fields: Readonly<Record<string, unknown>>, key: string): unknown {
  if (Object.prototype.hasOwnProperty.call(fields, key)) {
    return fields[key];
  }
  if (!key.includes('.')) {
    return undefined;
  }
  const segments = key.split('.');
  let current: unknown = fields;
  for (const segment of segments) {
    if (!isPlainObject(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function matchesFieldFilters(
  fields: Readonly<Record<string, unknown>> | null,
  fieldFilters: readonly FieldFilter[],
): boolean {
  if (fields === null) {
    return false;
  }
  for (const filter of fieldFilters) {
    const rawValue = lookupFieldValue(fields, filter.key);
    if (rawValue === undefined || rawValue === null) {
      return false;
    }
    if (typeof rawValue === 'object') {
      if (JSON.stringify(rawValue).toLowerCase() !== filter.value.toLowerCase()) {
        return false;
      }
      continue;
    }
    if (String(rawValue).toLowerCase() !== filter.value.toLowerCase()) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates a `FilterQuery` against a `LogIndexer`, returning a compact `Uint32Array`
 * of matching logical entry indices and per-level counts.
 * Uses pure in-memory typed-array filtering first and streams raw bytes only when
 * text search or structured field filters are active.
 */
export async function executeFilter(
  indexer: LogIndexer,
  query: FilterQuery,
): Promise<FilterExecutionResult> {
  const entryCount = indexer.getEntryCount();
  const levelCounts = createEmptyLevelCounts();

  const search = query.search;
  const hasSearch = search !== undefined && search.text.length > 0;
  let searchRegex: RegExp | null = null;
  let lowerSearchNeedle = '';

  if (hasSearch) {
    if (search.isRegex) {
      try {
        searchRegex = new RegExp(search.text, search.caseSensitive ? '' : 'i');
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          matchedIndices: new Uint32Array(0),
          levelCounts,
          regexError: message,
        };
      }
    } else if (!search.caseSensitive) {
      lowerSearchNeedle = search.text.toLowerCase();
    }
  }

  const normalizedFieldFilters = (query.fieldFilters ?? []).filter(
    (item) => item.key.trim().length > 0,
  );
  const hasFieldFilters = normalizedFieldFilters.length > 0;
  const allowedLevelMask = buildAllowedLevelMask(query);
  const timeRange = query.timeRange;

  // Ultra-fast path: unfiltered query returns all entries with zero disk I/O.
  if (query.levels === undefined && timeRange === undefined && !hasSearch && !hasFieldFilters) {
    const allIndices = new Uint32Array(entryCount);
    for (let i = 0; i < entryCount; i += 1) {
      allIndices[i] = i;
    }
    return {
      matchedIndices: allIndices,
      levelCounts: indexer.getLevelCounts(),
    };
  }

  // If caller explicitly passed an empty levels allow-list, nothing can match.
  if (allowedLevelMask === 0 || entryCount === 0) {
    return {
      matchedIndices: new Uint32Array(0),
      levelCounts,
    };
  }

  // Phase 1: Pure in-memory typed-array filtering (levels, timeRange, hasStructuredData)
  const candidates: number[] = [];
  for (let i = 0; i < entryCount; i += 1) {
    const levelCode = indexer.getLevelCode(i);
    if ((allowedLevelMask & (1 << levelCode)) === 0) {
      continue;
    }

    if (timeRange !== undefined) {
      const ts = indexer.getTimestampMs(i);
      if (Number.isNaN(ts) || ts < timeRange.startMs || ts > timeRange.endMs) {
        continue;
      }
    }

    if (hasFieldFilters && !indexer.hasStructuredData(i)) {
      continue;
    }

    candidates.push(i);
  }

  // If no disk-backed predicates are active, finalize immediately.
  if (!hasSearch && !hasFieldFilters) {
    const matched = new Uint32Array(candidates.length);
    for (let i = 0; i < candidates.length; i += 1) {
      const entryIndex = candidates[i];
      if (entryIndex !== undefined) {
        matched[i] = entryIndex;
        levelCounts[levelFromCode(indexer.getLevelCode(entryIndex))] += 1;
      }
    }
    return {
      matchedIndices: matched,
      levelCounts,
    };
  }

  // Phase 2: Batched streaming disk scan over Phase 1 candidates
  const matchedList: number[] = [];
  for (let offset = 0; offset < candidates.length; offset += TEXT_SCAN_BATCH_SIZE) {
    const batch = candidates.slice(offset, offset + TEXT_SCAN_BATCH_SIZE);
    const rawTexts = await indexer.readRawEntries(batch);

    for (let i = 0; i < batch.length; i += 1) {
      const entryIndex = batch[i];
      const rawText = rawTexts[i];
      if (entryIndex === undefined || rawText === undefined) {
        continue;
      }

      if (hasSearch && search !== undefined) {
        let textMatched: boolean;
        if (searchRegex !== null) {
          textMatched = searchRegex.test(rawText);
        } else if (search.caseSensitive) {
          textMatched = rawText.includes(search.text);
        } else {
          textMatched = rawText.toLowerCase().includes(lowerSearchNeedle);
        }
        if (!textMatched) {
          continue;
        }
      }

      if (hasFieldFilters) {
        const fields = extractStructuredFields(rawText, indexer.getFormat(entryIndex));
        if (!matchesFieldFilters(fields, normalizedFieldFilters)) {
          continue;
        }
      }

      matchedList.push(entryIndex);
      levelCounts[levelFromCode(indexer.getLevelCode(entryIndex))] += 1;
    }
  }

  return {
    matchedIndices: Uint32Array.from(matchedList),
    levelCounts,
  };
}

/**
 * Hydrates a virtual viewport window `[startIndex, startIndex + count)` over `matchedIndices`
 * and computes `deltaMs` relative to the previous matched timestamped entry.
 */
export async function hydrateMatchedWindow(
  indexer: LogIndexer,
  matchedIndices: Uint32Array,
  startIndex: number,
  count: number,
): Promise<readonly LogEntry[]> {
  const safeStart = Math.max(0, Math.floor(startIndex));
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0 || safeStart >= matchedIndices.length) {
    return [];
  }

  const endIndex = Math.min(matchedIndices.length, safeStart + safeCount);
  const windowSlice = matchedIndices.subarray(safeStart, endIndex);

  // Locate the nearest preceding matched entry with a valid timestamp for accurate Δt on row 0.
  let previousTimestampMs: number | null = null;
  for (let i = safeStart - 1; i >= 0; i -= 1) {
    const prevEntryIndex = matchedIndices[i];
    if (prevEntryIndex !== undefined) {
      const ts = indexer.getTimestampMs(prevEntryIndex);
      if (!Number.isNaN(ts)) {
        previousTimestampMs = ts;
        break;
      }
    }
  }

  return indexer.readEntrySlice(windowSlice, previousTimestampMs);
}
