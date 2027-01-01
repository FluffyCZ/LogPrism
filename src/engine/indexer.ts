import { open, stat, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  createEmptyLevelCounts,
  type FileStats,
  type LevelCounts,
  type LogEntry,
  type LogEntryDetail,
  type LogFormat,
  type LogLevel,
  type MutableLevelCounts,
} from '../shared/types';
import { parseEntryForDetail, parseEntryForRow, parseLineForIndex } from './parsers/index';
import { codeFromLevel, levelFromCode } from './parsers/levels';
import type { FoldContext } from './parsers/multiline';

export const DEFAULT_INDEX_CHUNK_SIZE = 256 * 1024; // 256 KB
const INITIAL_CAPACITY = 1024;
const MAX_COALESCED_GAP_BYTES = 64 * 1024;
const MAX_COALESCED_SPAN_BYTES = 512 * 1024;

const FLAG_MULTILINE = 0x01;
const FLAG_HAS_STRUCTURED_DATA = 0x02;
const FLAG_FORMAT_SHIFT = 2;
const FLAG_FORMAT_MASK = 0x0c;

const FORMAT_CODE_PLAINTEXT = 0;
const FORMAT_CODE_JSON = 1;
const FORMAT_CODE_LOGFMT = 2;

function codeFromFormat(format: LogFormat): number {
  switch (format) {
    case 'json':
      return FORMAT_CODE_JSON;
    case 'logfmt':
      return FORMAT_CODE_LOGFMT;
    case 'plaintext':
      return FORMAT_CODE_PLAINTEXT;
  }
}

function formatFromCode(code: number): LogFormat {
  switch (code) {
    case FORMAT_CODE_JSON:
      return 'json';
    case FORMAT_CODE_LOGFMT:
      return 'logfmt';
    default:
      return 'plaintext';
  }
}

function normalizeCrLf(text: string): string {
  return text.includes('\r') ? text.replace(/\r\n/g, '\n').replace(/\r/g, '\n') : text;
}

export interface LogIndexerOptions {
  readonly chunkSize?: number;
}

export interface AppendIndexResult {
  readonly stats: FileStats;
  readonly appendedEntries: number;
  readonly reindexed: boolean;
  readonly changed: boolean;
}

interface IndexedRangeRequest {
  readonly requestPosition: number;
  readonly byteOffset: number;
  readonly byteLength: number;
}

/**
 * Streaming byte-offset indexer for large log files.
 * Stores compact columnar typed arrays in memory without retaining raw log strings,
 * supporting lazy random-access row hydration and incremental tailing.
 */
export class LogIndexer {
  public readonly filePath: string;
  public readonly chunkSize: number;

  private capacity = INITIAL_CAPACITY;
  private byteOffsets = new Float64Array(INITIAL_CAPACITY);
  private byteLengths = new Uint32Array(INITIAL_CAPACITY);
  private lineNumbers = new Uint32Array(INITIAL_CAPACITY);
  private lineCounts = new Uint32Array(INITIAL_CAPACITY);
  private timestampsMs = new Float64Array(INITIAL_CAPACITY);
  private levelCodes = new Uint8Array(INITIAL_CAPACITY);
  private flags = new Uint8Array(INITIAL_CAPACITY);

  private entryCount = 0;
  private totalLines = 0;
  private fileSizeBytes = 0;
  private indexedBytes = 0;
  private loadTimeMs = 0;
  private minTimestampMs: number | null = null;
  private maxTimestampMs: number | null = null;
  private levelCounts: MutableLevelCounts = createEmptyLevelCounts();

  private lastLineEndedWithNewline = true;
  private openJsonBraceDepth = 0;

  constructor(filePath: string, options: LogIndexerOptions = {}) {
    this.filePath = filePath;
    const requestedChunk = options.chunkSize ?? DEFAULT_INDEX_CHUNK_SIZE;
    this.chunkSize = Math.max(16, Math.floor(requestedChunk));
  }

  public getEntryCount(): number {
    return this.entryCount;
  }

  public getTotalLines(): number {
    return this.totalLines;
  }

  public getIndexedBytes(): number {
    return this.indexedBytes;
  }

  public getByteOffset(entryIndex: number): number {
    return this.byteOffsets[entryIndex] ?? 0;
  }

  public getByteLength(entryIndex: number): number {
    return this.byteLengths[entryIndex] ?? 0;
  }

  public getLineNumber(entryIndex: number): number {
    return this.lineNumbers[entryIndex] ?? 0;
  }

  public getLineCount(entryIndex: number): number {
    return this.lineCounts[entryIndex] ?? 0;
  }

  public getTimestampMs(entryIndex: number): number {
    return this.timestampsMs[entryIndex] ?? Number.NaN;
  }

  public getLevelCode(entryIndex: number): number {
    return this.levelCodes[entryIndex] ?? codeFromLevel('unknown');
  }

  public getLevel(entryIndex: number): LogLevel {
    return levelFromCode(this.getLevelCode(entryIndex));
  }

  public getFormat(entryIndex: number): LogFormat {
    const flag = this.flags[entryIndex] ?? 0;
    return formatFromCode((flag & FLAG_FORMAT_MASK) >> FLAG_FORMAT_SHIFT);
  }

  public isMultiline(entryIndex: number): boolean {
    return ((this.flags[entryIndex] ?? 0) & FLAG_MULTILINE) !== 0;
  }

  public hasStructuredData(entryIndex: number): boolean {
    return ((this.flags[entryIndex] ?? 0) & FLAG_HAS_STRUCTURED_DATA) !== 0;
  }

  public getLevelCounts(): LevelCounts {
    return { ...this.levelCounts };
  }

  public getStats(): FileStats {
    return {
      filePath: this.filePath,
      fileName: path.basename(this.filePath),
      fileSizeBytes: this.fileSizeBytes,
      totalLines: this.totalLines,
      totalEntries: this.entryCount,
      indexedBytes: this.indexedBytes,
      loadTimeMs: this.loadTimeMs,
      minTimestampMs: this.minTimestampMs,
      maxTimestampMs: this.maxTimestampMs,
    };
  }

  /**
   * Performs a full streaming index of the file from byte offset 0.
   */
  public async index(): Promise<FileStats> {
    const startedAt = performance.now();
    this.resetState();

    const handle = await open(this.filePath, 'r');
    try {
      const fileStat = await handle.stat();
      this.fileSizeBytes = fileStat.size;
      if (fileStat.size > 0) {
        const bytesConsumed = await this.streamFromOffset(handle, 0);
        this.indexedBytes = bytesConsumed;
        this.fileSizeBytes = Math.max(fileStat.size, bytesConsumed);
      }
    } finally {
      await handle.close();
    }

    this.loadTimeMs = Math.round((performance.now() - startedAt) * 100) / 100;
    return this.getStats();
  }

  /**
   * Incrementally indexes newly appended bytes when the file grows.
   * Performs a clean full re-index if the file shrank (truncated or rotated).
   */
  public async appendFromOffset(): Promise<AppendIndexResult> {
    const fileStat = await stat(this.filePath);

    if (fileStat.size < this.indexedBytes) {
      const stats = await this.index();
      return {
        stats,
        appendedEntries: this.entryCount,
        reindexed: true,
        changed: true,
      };
    }

    if (fileStat.size === this.indexedBytes) {
      return {
        stats: this.getStats(),
        appendedEntries: 0,
        reindexed: false,
        changed: false,
      };
    }

    const previousEntries = this.entryCount;
    const previousLines = this.totalLines;
    const previousIndexedBytes = this.indexedBytes;
    let startOffset = this.indexedBytes;

    // If the previous pass ended mid-line (no trailing '\n'), roll back the last logical entry
    // so partial-line flushes are re-parsed cleanly without splitting the line.
    if (!this.lastLineEndedWithNewline && this.entryCount > 0) {
      startOffset = this.rollbackLastEntry();
    }

    const handle = await open(this.filePath, 'r');
    try {
      const bytesConsumed = await this.streamFromOffset(handle, startOffset);
      this.indexedBytes = bytesConsumed;
      this.fileSizeBytes = Math.max(fileStat.size, bytesConsumed);
    } finally {
      await handle.close();
    }

    const appendedEntries = Math.max(0, this.entryCount - previousEntries);
    const changed =
      this.indexedBytes !== previousIndexedBytes ||
      this.totalLines !== previousLines ||
      this.entryCount !== previousEntries;

    return {
      stats: this.getStats(),
      appendedEntries,
      reindexed: false,
      changed,
    };
  }

  /**
   * Reads raw UTF-8 strings for the requested logical entry indices using coalesced
   * random-access `fileHandle.read` calls.
   */
  public async readRawEntries(entryIndices: ArrayLike<number>): Promise<string[]> {
    const length = entryIndices.length;
    if (length === 0) {
      return [];
    }

    const results = new Array<string>(length).fill('');
    const requests: IndexedRangeRequest[] = [];

    for (let i = 0; i < length; i += 1) {
      const entryIndex = entryIndices[i];
      if (entryIndex === undefined || entryIndex < 0 || entryIndex >= this.entryCount) {
        continue;
      }
      const byteOffset = this.byteOffsets[entryIndex] ?? 0;
      const byteLength = this.byteLengths[entryIndex] ?? 0;
      if (byteLength === 0) {
        continue;
      }
      requests.push({
        requestPosition: i,
        byteOffset,
        byteLength,
      });
    }

    if (requests.length === 0) {
      return results;
    }

    // Sort by byteOffset so nearby entries can be coalesced into sequential disk reads.
    requests.sort((a, b) => a.byteOffset - b.byteOffset);

    const handle = await open(this.filePath, 'r');
    try {
      let groupStart = 0;
      while (groupStart < requests.length) {
        const first = requests[groupStart];
        if (first === undefined) {
          break;
        }
        const spanStart = first.byteOffset;
        let spanEnd = first.byteOffset + first.byteLength;
        let groupEnd = groupStart + 1;

        while (groupEnd < requests.length) {
          const next = requests[groupEnd];
          if (next === undefined) {
            break;
          }
          const nextEnd = next.byteOffset + next.byteLength;
          const gap = next.byteOffset - spanEnd;
          const proposedSpan = Math.max(spanEnd, nextEnd) - spanStart;
          if (gap <= MAX_COALESCED_GAP_BYTES && proposedSpan <= MAX_COALESCED_SPAN_BYTES) {
            spanEnd = Math.max(spanEnd, nextEnd);
            groupEnd += 1;
          } else {
            break;
          }
        }

        const spanLength = spanEnd - spanStart;
        const buffer = Buffer.allocUnsafe(spanLength);
        let totalRead = 0;
        while (totalRead < spanLength) {
          const { bytesRead } = await handle.read(
            buffer,
            totalRead,
            spanLength - totalRead,
            spanStart + totalRead,
          );
          if (bytesRead === 0) {
            break;
          }
          totalRead += bytesRead;
        }

        for (let k = groupStart; k < groupEnd; k += 1) {
          const req = requests[k];
          if (req === undefined) {
            continue;
          }
          const relStart = req.byteOffset - spanStart;
          const relEnd = Math.min(totalRead, relStart + req.byteLength);
          if (relStart < relEnd) {
            results[req.requestPosition] = buffer.toString('utf8', relStart, relEnd);
          }
        }

        groupStart = groupEnd;
      }
    } finally {
      await handle.close();
    }

    return results;
  }

  /**
   * Lazily hydrates a slice of logical entries into `LogEntry` records for virtual scrolling.
   */
  public async readEntrySlice(
    entryIndices: ArrayLike<number>,
    initialPreviousTimestampMs: number | null = null,
  ): Promise<readonly LogEntry[]> {
    const rawEntries = await this.readRawEntries(entryIndices);
    const rows: LogEntry[] = [];
    let prevTimestampMs = initialPreviousTimestampMs;

    for (let i = 0; i < entryIndices.length; i += 1) {
      const entryIndex = entryIndices[i];
      if (entryIndex === undefined || entryIndex < 0 || entryIndex >= this.entryCount) {
        continue;
      }

      const rawText = rawEntries[i] ?? '';
      const summary = parseEntryForRow(rawText);
      const indexedTs = this.timestampsMs[entryIndex] ?? Number.NaN;
      const timestampMs = Number.isNaN(indexedTs) ? null : indexedTs;

      let deltaMs: number | null = null;
      if (timestampMs !== null) {
        if (prevTimestampMs !== null) {
          deltaMs = timestampMs - prevTimestampMs;
        }
        prevTimestampMs = timestampMs;
      }

      rows.push({
        entryIndex,
        lineNumber: this.lineNumbers[entryIndex] ?? 1,
        lineCount: this.lineCounts[entryIndex] ?? 1,
        byteOffset: this.byteOffsets[entryIndex] ?? 0,
        byteLength: this.byteLengths[entryIndex] ?? 0,
        timestampMs,
        deltaMs,
        level: this.getLevel(entryIndex),
        format: this.getFormat(entryIndex),
        message: summary.message,
        ...(summary.logger !== undefined ? { logger: summary.logger } : {}),
        isMultiline: this.isMultiline(entryIndex),
        hasStructuredData: this.hasStructuredData(entryIndex),
      });
    }

    return rows;
  }

  /**
   * Lazily hydrates the complete detail payload (full raw text, structured fields, source links)
   * for a single logical entry.
   */
  public async readEntryDetail(entryIndex: number): Promise<LogEntryDetail | null> {
    if (!Number.isInteger(entryIndex) || entryIndex < 0 || entryIndex >= this.entryCount) {
      return null;
    }

    const byteOffset = this.byteOffsets[entryIndex] ?? 0;
    const byteLength = this.byteLengths[entryIndex] ?? 0;

    let rawText = '';
    if (byteLength > 0) {
      const handle = await open(this.filePath, 'r');
      try {
        const buffer = Buffer.allocUnsafe(byteLength);
        let totalRead = 0;
        while (totalRead < byteLength) {
          const { bytesRead } = await handle.read(
            buffer,
            totalRead,
            byteLength - totalRead,
            byteOffset + totalRead,
          );
          if (bytesRead === 0) {
            break;
          }
          totalRead += bytesRead;
        }
        rawText = normalizeCrLf(buffer.toString('utf8', 0, totalRead));
      } finally {
        await handle.close();
      }
    }

    const detail = parseEntryForDetail(rawText);
    const indexedTs = this.timestampsMs[entryIndex] ?? Number.NaN;
    const timestampMs = Number.isNaN(indexedTs) ? null : indexedTs;

    return {
      entryIndex,
      lineNumber: this.lineNumbers[entryIndex] ?? 1,
      lineCount: this.lineCounts[entryIndex] ?? 1,
      byteOffset,
      byteLength,
      timestampMs,
      level: this.getLevel(entryIndex),
      format: this.getFormat(entryIndex),
      message: detail.message,
      ...(detail.logger !== undefined ? { logger: detail.logger } : {}),
      raw: rawText,
      fields: detail.fields,
      sourceLinks: detail.sourceLinks,
    };
  }

  private resetState(): void {
    this.capacity = INITIAL_CAPACITY;
    this.byteOffsets = new Float64Array(INITIAL_CAPACITY);
    this.byteLengths = new Uint32Array(INITIAL_CAPACITY);
    this.lineNumbers = new Uint32Array(INITIAL_CAPACITY);
    this.lineCounts = new Uint32Array(INITIAL_CAPACITY);
    this.timestampsMs = new Float64Array(INITIAL_CAPACITY);
    this.levelCodes = new Uint8Array(INITIAL_CAPACITY);
    this.flags = new Uint8Array(INITIAL_CAPACITY);
    this.entryCount = 0;
    this.totalLines = 0;
    this.fileSizeBytes = 0;
    this.indexedBytes = 0;
    this.minTimestampMs = null;
    this.maxTimestampMs = null;
    this.levelCounts = createEmptyLevelCounts();
    this.lastLineEndedWithNewline = true;
    this.openJsonBraceDepth = 0;
  }

  private ensureCapacity(required: number): void {
    if (required <= this.capacity) {
      return;
    }
    let nextCapacity = this.capacity;
    while (nextCapacity < required) {
      nextCapacity *= 2;
    }

    const nextOffsets = new Float64Array(nextCapacity);
    nextOffsets.set(this.byteOffsets);
    this.byteOffsets = nextOffsets;

    const nextLengths = new Uint32Array(nextCapacity);
    nextLengths.set(this.byteLengths);
    this.byteLengths = nextLengths;

    const nextLineNumbers = new Uint32Array(nextCapacity);
    nextLineNumbers.set(this.lineNumbers);
    this.lineNumbers = nextLineNumbers;

    const nextLineCounts = new Uint32Array(nextCapacity);
    nextLineCounts.set(this.lineCounts);
    this.lineCounts = nextLineCounts;

    const nextTimestamps = new Float64Array(nextCapacity);
    nextTimestamps.set(this.timestampsMs);
    this.timestampsMs = nextTimestamps;

    const nextLevels = new Uint8Array(nextCapacity);
    nextLevels.set(this.levelCodes);
    this.levelCodes = nextLevels;

    const nextFlags = new Uint8Array(nextCapacity);
    nextFlags.set(this.flags);
    this.flags = nextFlags;

    this.capacity = nextCapacity;
  }

  private rollbackLastEntry(): number {
    const lastIdx = this.entryCount - 1;
    const rollbackOffset = this.byteOffsets[lastIdx] ?? 0;
    const rolledBackLines = this.lineCounts[lastIdx] ?? 0;
    const rolledBackLevel = levelFromCode(this.levelCodes[lastIdx] ?? codeFromLevel('unknown'));
    const rolledBackTs = this.timestampsMs[lastIdx] ?? Number.NaN;

    this.entryCount -= 1;
    this.totalLines = Math.max(0, this.totalLines - rolledBackLines);
    this.levelCounts[rolledBackLevel] = Math.max(0, this.levelCounts[rolledBackLevel] - 1);
    this.openJsonBraceDepth = 0;

    if (
      !Number.isNaN(rolledBackTs) &&
      (rolledBackTs === this.minTimestampMs || rolledBackTs === this.maxTimestampMs)
    ) {
      this.recomputeMinMaxTimestamps();
    }

    return rollbackOffset;
  }

  private recomputeMinMaxTimestamps(): void {
    let minTs: number | null = null;
    let maxTs: number | null = null;
    for (let i = 0; i < this.entryCount; i += 1) {
      const ts = this.timestampsMs[i] ?? Number.NaN;
      if (!Number.isNaN(ts)) {
        if (minTs === null || ts < minTs) {
          minTs = ts;
        }
        if (maxTs === null || ts > maxTs) {
          maxTs = ts;
        }
      }
    }
    this.minTimestampMs = minTs;
    this.maxTimestampMs = maxTs;
  }

  private async streamFromOffset(handle: FileHandle, startOffset: number): Promise<number> {
    const chunkBuffer = Buffer.allocUnsafe(this.chunkSize);
    let fileOffset = startOffset;
    let carry: Buffer = Buffer.alloc(0);
    let carryByteOffset = startOffset;
    let endedWithNewline = true;

    while (true) {
      const { bytesRead } = await handle.read(chunkBuffer, 0, chunkBuffer.length, fileOffset);
      if (bytesRead === 0) {
        break;
      }

      let scanStart = 0;
      while (scanStart < bytesRead) {
        const newlineIdx = chunkBuffer.indexOf(0x0a, scanStart);
        if (newlineIdx === -1 || newlineIdx >= bytesRead) {
          const tail = Buffer.from(chunkBuffer.subarray(scanStart, bytesRead));
          if (carry.length === 0) {
            carryByteOffset = fileOffset + scanStart;
            carry = tail;
          } else {
            carry = Buffer.concat([carry, tail]);
          }
          endedWithNewline = false;
          break;
        }

        let lineBuf: Buffer;
        let lineStartOffset: number;
        if (carry.length > 0) {
          const part = chunkBuffer.subarray(scanStart, newlineIdx);
          lineBuf = Buffer.concat([carry, part]);
          lineStartOffset = carryByteOffset;
          carry = Buffer.alloc(0);
        } else {
          lineBuf = chunkBuffer.subarray(scanStart, newlineIdx);
          lineStartOffset = fileOffset + scanStart;
        }

        let contentLength = lineBuf.length;
        if (contentLength > 0 && lineBuf[contentLength - 1] === 0x0d) {
          contentLength -= 1;
        }

        const lineText = lineBuf.toString('utf8', 0, contentLength);
        this.ingestLine(lineText, lineStartOffset, contentLength);

        scanStart = newlineIdx + 1;
        endedWithNewline = true;
      }

      fileOffset += bytesRead;
    }

    if (carry.length > 0) {
      let contentLength = carry.length;
      if (contentLength > 0 && carry[contentLength - 1] === 0x0d) {
        contentLength -= 1;
      }
      const lineText = carry.toString('utf8', 0, contentLength);
      this.ingestLine(lineText, carryByteOffset, contentLength);
      endedWithNewline = false;
    }

    this.lastLineEndedWithNewline = endedWithNewline;
    return fileOffset;
  }

  private ingestLine(lineText: string, byteOffset: number, contentByteLength: number): void {
    this.totalLines += 1;
    const currentLineNumber = this.totalLines;

    const hasPreviousEntry = this.entryCount > 0;
    const prevIdx = this.entryCount - 1;
    const foldContext: FoldContext = {
      hasPreviousEntry,
      previousLevel: hasPreviousEntry ? this.getLevel(prevIdx) : 'unknown',
      previousIsMultiline: hasPreviousEntry ? this.isMultiline(prevIdx) : false,
      openJsonBraceDepth: this.openJsonBraceDepth,
    };

    const parsed = parseLineForIndex(lineText, foldContext);
    const closedMultilineJson = this.openJsonBraceDepth > 0 && parsed.nextOpenJsonBraceDepth === 0;
    this.openJsonBraceDepth = parsed.nextOpenJsonBraceDepth;

    if (parsed.isContinuation && hasPreviousEntry) {
      const prevStart = this.byteOffsets[prevIdx] ?? 0;
      const expandedLength = byteOffset + contentByteLength - prevStart;
      this.byteLengths[prevIdx] = expandedLength;
      this.lineCounts[prevIdx] = (this.lineCounts[prevIdx] ?? 1) + 1;
      let prevFlags = (this.flags[prevIdx] ?? 0) | FLAG_MULTILINE;
      if (closedMultilineJson) {
        prevFlags |= FLAG_HAS_STRUCTURED_DATA;
      }
      this.flags[prevIdx] = prevFlags;
      return;
    }

    const idx = this.entryCount;
    this.ensureCapacity(idx + 1);

    this.byteOffsets[idx] = byteOffset;
    this.byteLengths[idx] = contentByteLength;
    this.lineNumbers[idx] = currentLineNumber;
    this.lineCounts[idx] = 1;
    this.timestampsMs[idx] = parsed.timestampMs;

    const levelCode = codeFromLevel(parsed.level);
    this.levelCodes[idx] = levelCode;
    this.levelCounts[parsed.level] += 1;

    let entryFlags = (codeFromFormat(parsed.format) << FLAG_FORMAT_SHIFT) & FLAG_FORMAT_MASK;
    if (parsed.hasStructuredData) {
      entryFlags |= FLAG_HAS_STRUCTURED_DATA;
    }
    this.flags[idx] = entryFlags;

    if (!Number.isNaN(parsed.timestampMs)) {
      if (this.minTimestampMs === null || parsed.timestampMs < this.minTimestampMs) {
        this.minTimestampMs = parsed.timestampMs;
      }
      if (this.maxTimestampMs === null || parsed.timestampMs > this.maxTimestampMs) {
        this.maxTimestampMs = parsed.timestampMs;
      }
    }

    this.entryCount += 1;
  }
}
