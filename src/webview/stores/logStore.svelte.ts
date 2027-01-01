import { isHostToWebviewMessage, type HostToWebviewMessage } from '../../shared/protocol';
import {
  createEmptyLevelCounts,
  DEFAULT_HISTOGRAM_BUCKETS,
  DEFAULT_SLOW_DELTA_THRESHOLD_MS,
  DEFAULT_TAIL_POLL_INTERVAL_MS,
  type FieldFilter,
  type FileStats,
  type FilterQuery,
  type HistogramBucket,
  type LevelCounts,
  type LogEntry,
  type LogEntryDetail,
  type LogLevel,
  type TimeRange,
} from '../../shared/types';
import { DISPLAY_LEVELS } from '../utils/format';
import { postToHost } from '../vscodeApi';
import { PagedRowCache } from './rowCache';

export type ViewPhase = 'connecting' | 'loading' | 'ready' | 'error';

const SEARCH_DEBOUNCE_MS = 150;

export class LogPrismStore {
  public phase = $state<ViewPhase>('connecting');
  public loadingFileName = $state<string>('');
  public loadingFilePath = $state<string>('');
  public errorMessage = $state<string>('');
  public errorCode = $state<string | undefined>(undefined);

  public stats = $state.raw<FileStats | null>(null);
  public totalLevelCounts = $state.raw<LevelCounts>(createEmptyLevelCounts());
  public filteredLevelCounts = $state.raw<LevelCounts>(createEmptyLevelCounts());
  public histogram = $state.raw<readonly HistogramBucket[]>([]);
  public totalMatched = $state<number>(0);

  // Filter state
  public enabledLevels = $state.raw<readonly LogLevel[]>([...DISPLAY_LEVELS]);
  public searchText = $state<string>('');
  public searchCaseSensitive = $state<boolean>(false);
  public searchIsRegex = $state<boolean>(false);
  public regexError = $state<string | undefined>(undefined);
  public fieldFilters = $state.raw<readonly FieldFilter[]>([]);
  public timeRange = $state.raw<TimeRange | null>(null);
  public isFiltering = $state<boolean>(false);

  // Live tail state
  public tailEnabled = $state<boolean>(false);
  public tailFollowPinned = $state<boolean>(true);
  public tailUpdateSeq = $state<number>(0);

  // User-configurable settings
  public histogramBucketCount = $state<number>(DEFAULT_HISTOGRAM_BUCKETS);
  public slowDeltaThresholdMs = $state<number>(DEFAULT_SLOW_DELTA_THRESHOLD_MS);
  public tailPollIntervalMs = $state<number>(DEFAULT_TAIL_POLL_INTERVAL_MS);

  // Virtualized row hydration state
  public cacheVersion = $state<number>(0);
  public filterVersion = $state<number>(0);

  // Selection & Inspector state
  public selectedFilteredIndex = $state<number | null>(null);
  public selectedEntryIndex = $state<number | null>(null);
  public detail = $state.raw<LogEntryDetail | null>(null);
  public detailLoading = $state<boolean>(false);

  public readonly hasLevelFilter = $derived(this.enabledLevels.length < DISPLAY_LEVELS.length);

  public readonly hasActiveFilters = $derived(
    this.hasLevelFilter ||
      this.searchText.length > 0 ||
      this.fieldFilters.length > 0 ||
      this.timeRange !== null,
  );

  public readonly hasTimestamps = $derived(
    this.stats !== null && this.stats.minTimestampMs !== null,
  );

  private readonly rowCache = new PagedRowCache();
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingDetailFilteredIndex: number | null = null;
  private lastRequestedRange: { startRow: number; endRow: number } = { startRow: 0, endRow: 40 };

  public init(): void {
    postToHost({ type: 'ready' });
  }

  public dispose(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  public isLevelEnabled(level: LogLevel): boolean {
    return this.enabledLevels.includes(level);
  }

  public getPillCount(level: LogLevel): number {
    if (!this.hasLevelFilter) {
      return this.filteredLevelCounts[level];
    }
    return this.isLevelEnabled(level)
      ? this.filteredLevelCounts[level]
      : this.totalLevelCounts[level];
  }

  public getRow(filteredIndex: number): LogEntry | undefined {
    // Reading cacheVersion registers a reactive dependency for Svelte templates.
    void this.cacheVersion;
    return this.rowCache.getRow(filteredIndex);
  }

  public ensureRangeLoaded(startRow: number, endRow: number): void {
    this.lastRequestedRange = { startRow, endRow };
    if (this.phase !== 'ready' || this.totalMatched <= 0) {
      return;
    }
    const requests = this.rowCache.requestRange(startRow, endRow, this.totalMatched);
    for (const req of requests) {
      postToHost({
        type: 'fetchRows',
        startIndex: req.startIndex,
        count: req.count,
      });
    }
  }

  public handleWindowMessage(rawPayload: unknown): void {
    if (!isHostToWebviewMessage(rawPayload)) {
      return;
    }
    this.handleHostMessage(rawPayload);
  }

  public reloadFile(): void {
    this.cancelPendingSearch();
    this.resetFiltersState();
    this.closeInspector();
    postToHost({ type: 'reloadFile' });
  }

  public openRawText(): void {
    postToHost({ type: 'openRawText' });
  }

  public toggleTailMode(): void {
    const nextEnabled = !this.tailEnabled;
    if (nextEnabled) {
      this.tailFollowPinned = true;
    }
    postToHost({ type: 'setTailMode', enabled: nextEnabled });
  }

  public setTailFollowPinned(pinned: boolean): void {
    if (this.tailFollowPinned !== pinned) {
      this.tailFollowPinned = pinned;
    }
  }

  public resumeTailFollow(): void {
    this.tailFollowPinned = true;
    this.tailUpdateSeq += 1;
  }

  public toggleLevel(level: LogLevel): void {
    if (this.enabledLevels.includes(level)) {
      this.enabledLevels = this.enabledLevels.filter((item) => item !== level);
    } else {
      this.enabledLevels = DISPLAY_LEVELS.filter(
        (item) => item === level || this.enabledLevels.includes(item),
      );
    }
    this.dispatchFilterNow();
  }

  public soloLevel(level: LogLevel): void {
    if (this.enabledLevels.length === 1 && this.enabledLevels[0] === level) {
      this.enabledLevels = [...DISPLAY_LEVELS];
    } else {
      this.enabledLevels = [level];
    }
    this.dispatchFilterNow();
  }

  public restoreAllLevels(): void {
    if (this.enabledLevels.length === DISPLAY_LEVELS.length) {
      return;
    }
    this.enabledLevels = [...DISPLAY_LEVELS];
    this.dispatchFilterNow();
  }

  public setSearchText(value: string): void {
    this.searchText = value;
    this.scheduleDebouncedFilter();
  }

  public toggleSearchCaseSensitive(): void {
    this.searchCaseSensitive = !this.searchCaseSensitive;
    if (this.searchText.length > 0) {
      this.dispatchFilterNow();
    }
  }

  public toggleSearchIsRegex(): void {
    this.searchIsRegex = !this.searchIsRegex;
    if (this.searchText.length > 0 || this.regexError !== undefined) {
      this.dispatchFilterNow();
    }
  }

  public addFieldFilter(key: string, value: string): void {
    const trimmedKey = key.trim();
    if (trimmedKey.length === 0) {
      return;
    }
    const alreadyExists = this.fieldFilters.some(
      (item) => item.key === trimmedKey && item.value.toLowerCase() === value.toLowerCase(),
    );
    if (alreadyExists) {
      return;
    }
    this.fieldFilters = [...this.fieldFilters, { key: trimmedKey, value }];
    this.dispatchFilterNow();
  }

  public removeFieldFilter(index: number): void {
    this.fieldFilters = this.fieldFilters.filter((_, idx) => idx !== index);
    this.dispatchFilterNow();
  }

  public setTimeRange(range: TimeRange | null): void {
    this.timeRange = range;
    this.dispatchFilterNow();
  }

  public clearAllFilters(): void {
    this.cancelPendingSearch();
    this.resetFiltersState();
    this.dispatchFilterNow();
  }

  public selectRow(filteredIndex: number): void {
    if (this.totalMatched <= 0) {
      this.closeInspector();
      return;
    }
    const clamped = Math.max(0, Math.min(this.totalMatched - 1, filteredIndex));
    this.selectedFilteredIndex = clamped;

    const cached = this.rowCache.getRow(clamped);
    if (cached !== undefined) {
      this.pendingDetailFilteredIndex = null;
      this.requestDetailForEntry(cached.entryIndex);
    } else {
      this.pendingDetailFilteredIndex = clamped;
      this.detailLoading = true;
      this.ensureRangeLoaded(clamped, clamped + 1);
    }
  }

  public moveSelection(delta: number): number | null {
    if (this.totalMatched <= 0) {
      return null;
    }
    const baseIndex =
      this.selectedFilteredIndex === null
        ? delta >= 0
          ? 0
          : this.totalMatched - 1
        : this.selectedFilteredIndex + delta;
    const clamped = Math.max(0, Math.min(this.totalMatched - 1, baseIndex));
    this.selectRow(clamped);
    return clamped;
  }

  public closeInspector(): void {
    this.selectedFilteredIndex = null;
    this.selectedEntryIndex = null;
    this.pendingDetailFilteredIndex = null;
    this.detail = null;
    this.detailLoading = false;
  }

  public openSourceLink(filePath: string, line: number, column?: number): void {
    postToHost({
      type: 'openSourceLink',
      filePath,
      line,
      ...(column !== undefined ? { column } : {}),
    });
  }

  private requestDetailForEntry(entryIndex: number): void {
    if (this.selectedEntryIndex === entryIndex && this.detail?.entryIndex === entryIndex) {
      this.detailLoading = false;
      return;
    }
    this.selectedEntryIndex = entryIndex;
    this.detailLoading = true;
    postToHost({ type: 'fetchRowDetail', entryIndex });
  }

  private buildFilterQuery(): FilterQuery {
    const query: {
      levels?: readonly LogLevel[];
      timeRange?: TimeRange;
      search?: {
        readonly text: string;
        readonly isRegex: boolean;
        readonly caseSensitive: boolean;
      };
      fieldFilters?: readonly FieldFilter[];
    } = {};

    if (this.enabledLevels.length < DISPLAY_LEVELS.length) {
      query.levels = this.enabledLevels;
    }
    if (this.timeRange !== null) {
      query.timeRange = this.timeRange;
    }
    if (this.searchText.length > 0) {
      query.search = {
        text: this.searchText,
        isRegex: this.searchIsRegex,
        caseSensitive: this.searchCaseSensitive,
      };
    }
    if (this.fieldFilters.length > 0) {
      query.fieldFilters = this.fieldFilters;
    }

    return query;
  }

  private cancelPendingSearch(): void {
    if (this.searchTimer !== null) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
  }

  private resetFiltersState(): void {
    this.enabledLevels = [...DISPLAY_LEVELS];
    this.searchText = '';
    this.regexError = undefined;
    this.fieldFilters = [];
    this.timeRange = null;
  }

  private scheduleDebouncedFilter(): void {
    this.cancelPendingSearch();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.dispatchFilterNow();
    }, SEARCH_DEBOUNCE_MS);
  }

  private dispatchFilterNow(): void {
    this.cancelPendingSearch();
    if (this.phase !== 'ready') {
      return;
    }
    this.isFiltering = true;
    postToHost({
      type: 'applyFilter',
      query: this.buildFilterQuery(),
      bucketCount: this.histogramBucketCount,
    });
  }

  private handleHostMessage(message: HostToWebviewMessage): void {
    switch (message.type) {
      case 'fileLoading':
        this.phase = 'loading';
        this.loadingFileName = message.fileName;
        this.loadingFilePath = message.filePath;
        this.errorMessage = '';
        this.errorCode = undefined;
        this.regexError = undefined;
        this.isFiltering = false;
        this.rowCache.invalidateAll();
        this.cacheVersion += 1;
        this.closeInspector();
        return;

      case 'fileIndexed':
        this.phase = 'ready';
        this.stats = message.stats;
        this.totalLevelCounts = message.levelCounts;
        this.filteredLevelCounts = message.levelCounts;
        this.histogram = message.histogram;
        this.totalMatched = message.totalMatched;
        this.errorMessage = '';
        this.errorCode = undefined;
        this.regexError = undefined;
        this.isFiltering = false;
        this.rowCache.invalidateAll();
        this.cacheVersion += 1;
        this.filterVersion += 1;
        this.closeInspector();
        if (message.totalMatched > 0) {
          this.ensureRangeLoaded(0, 60);
        }
        return;

      case 'filterResult':
        this.isFiltering = false;
        this.totalMatched = message.totalMatched;
        this.filteredLevelCounts = message.levelCounts;
        this.histogram = message.histogram;
        this.regexError = message.regexError;
        this.rowCache.invalidateAll();
        this.cacheVersion += 1;
        this.filterVersion += 1;
        this.closeInspector();
        if (message.totalMatched > 0) {
          this.ensureRangeLoaded(0, 60);
        }
        return;

      case 'rowsResult':
        this.rowCache.setPageRows(message.startIndex, message.rows);
        this.cacheVersion += 1;
        if (this.pendingDetailFilteredIndex !== null) {
          const hydrated = this.rowCache.getRow(this.pendingDetailFilteredIndex);
          if (hydrated !== undefined) {
            this.pendingDetailFilteredIndex = null;
            this.requestDetailForEntry(hydrated.entryIndex);
          }
        }
        return;

      case 'rowDetailResult':
        if (this.selectedEntryIndex === message.detail.entryIndex) {
          this.detail = message.detail;
          this.detailLoading = false;
        }
        return;

      case 'tailModeChanged':
        this.tailEnabled = message.enabled;
        if (message.enabled && this.tailFollowPinned && this.totalMatched > 0) {
          this.tailUpdateSeq += 1;
        }
        return;

      case 'fileUpdated': {
        const previousMatched = this.totalMatched;
        this.stats = message.stats;
        this.totalLevelCounts = message.levelCounts;
        this.filteredLevelCounts = message.filteredLevelCounts;
        this.histogram = message.histogram;
        this.totalMatched = message.totalMatched;

        if (message.reindexed) {
          this.rowCache.invalidateAll();
          this.closeInspector();
        } else {
          this.rowCache.invalidateFrom(previousMatched > 0 ? previousMatched - 1 : 0);
        }
        this.cacheVersion += 1;

        if (this.tailEnabled && this.tailFollowPinned && message.totalMatched > 0) {
          const tailStart = Math.max(0, message.totalMatched - 60);
          this.ensureRangeLoaded(tailStart, message.totalMatched - 1);
          this.tailUpdateSeq += 1;
        } else if (message.totalMatched > 0) {
          this.ensureRangeLoaded(this.lastRequestedRange.startRow, this.lastRequestedRange.endRow);
        }
        return;
      }

      case 'settingsUpdated':
        this.histogramBucketCount = message.settings.histogramBucketCount;
        this.slowDeltaThresholdMs = message.settings.slowDeltaThresholdMs;
        this.tailPollIntervalMs = message.settings.tailPollIntervalMs;
        return;

      case 'histogramUpdated':
        this.histogram = message.histogram;
        return;

      case 'error':
        this.phase = 'error';
        this.isFiltering = false;
        this.errorMessage = message.message;
        this.errorCode = message.code;
        return;
    }
  }
}
