import type { LogEntry } from '../../shared/types';

export const DEFAULT_PAGE_SIZE = 160;
export const DEFAULT_MAX_CACHED_PAGES = 48;

export interface PageRequest {
  readonly pageIndex: number;
  readonly startIndex: number;
  readonly count: number;
}

/**
 * Memory-bounded LRU page cache for virtualized log table rows.
 * Deduplicates in-flight page fetches and supports full or trailing-edge invalidation.
 */
export class PagedRowCache {
  public readonly pageSize: number;
  public readonly maxPages: number;

  private readonly pages = new Map<number, readonly LogEntry[]>();
  private readonly inFlight = new Set<number>();

  constructor(pageSize: number = DEFAULT_PAGE_SIZE, maxPages: number = DEFAULT_MAX_CACHED_PAGES) {
    this.pageSize = Math.max(1, Math.floor(pageSize));
    this.maxPages = Math.max(2, Math.floor(maxPages));
  }

  public getRow(filteredIndex: number): LogEntry | undefined {
    if (filteredIndex < 0) {
      return undefined;
    }
    const pageIndex = Math.floor(filteredIndex / this.pageSize);
    const page = this.pages.get(pageIndex);
    if (page === undefined) {
      return undefined;
    }
    // Refresh LRU order on read.
    this.pages.delete(pageIndex);
    this.pages.set(pageIndex, page);
    return page[filteredIndex - pageIndex * this.pageSize];
  }

  public hasPage(pageIndex: number): boolean {
    return this.pages.has(pageIndex);
  }

  public isInFlight(pageIndex: number): boolean {
    return this.inFlight.has(pageIndex);
  }

  /**
   * Computes missing pages covering `[startRow, endRow]` plus a 1-page prefetch buffer
   * on both sides, marks them in-flight, and returns the deduplicated fetch descriptors.
   */
  public requestRange(startRow: number, endRow: number, totalRows: number): readonly PageRequest[] {
    if (totalRows <= 0) {
      return [];
    }

    const clampedStart = Math.max(0, Math.min(totalRows - 1, Math.floor(startRow)));
    const clampedEnd = Math.max(clampedStart, Math.min(totalRows - 1, Math.floor(endRow)));

    const firstVisiblePage = Math.floor(clampedStart / this.pageSize);
    const lastVisiblePage = Math.floor(clampedEnd / this.pageSize);
    const maxPageIndex = Math.floor((totalRows - 1) / this.pageSize);

    // Prioritize visible pages first, then 1 prefetch page ahead, then 1 prefetch page behind.
    const candidatePages: number[] = [];
    for (let p = firstVisiblePage; p <= lastVisiblePage; p += 1) {
      candidatePages.push(p);
    }
    if (lastVisiblePage + 1 <= maxPageIndex) {
      candidatePages.push(lastVisiblePage + 1);
    }
    if (firstVisiblePage - 1 >= 0) {
      candidatePages.push(firstVisiblePage - 1);
    }

    const requests: PageRequest[] = [];
    for (const pageIndex of candidatePages) {
      if (this.pages.has(pageIndex) || this.inFlight.has(pageIndex)) {
        continue;
      }
      this.inFlight.add(pageIndex);
      const startIndex = pageIndex * this.pageSize;
      const count = Math.min(this.pageSize, totalRows - startIndex);
      if (count > 0) {
        requests.push({ pageIndex, startIndex, count });
      }
    }

    return requests;
  }

  /**
   * Stores hydrated rows received from the worker.
   */
  public setPageRows(startIndex: number, rows: readonly LogEntry[]): void {
    const pageIndex = Math.floor(startIndex / this.pageSize);
    this.inFlight.delete(pageIndex);

    if (startIndex % this.pageSize === 0 && rows.length <= this.pageSize) {
      this.putPage(pageIndex, rows);
      return;
    }

    // Fallback for unaligned ranges: slice into page-sized chunks.
    let offset = 0;
    while (offset < rows.length) {
      const currentStart = startIndex + offset;
      const targetPage = Math.floor(currentStart / this.pageSize);
      const pageOffset = currentStart - targetPage * this.pageSize;
      const take = Math.min(this.pageSize - pageOffset, rows.length - offset);
      if (pageOffset === 0) {
        this.inFlight.delete(targetPage);
        this.putPage(targetPage, rows.slice(offset, offset + take));
      }
      offset += take;
    }
  }

  /**
   * Clears cached pages starting from `filteredIndex` onward (used on incremental tail appends).
   */
  public invalidateFrom(filteredIndex: number): void {
    const startPage = Math.max(0, Math.floor(filteredIndex / this.pageSize));
    for (const pageIndex of [...this.pages.keys()]) {
      if (pageIndex >= startPage) {
        this.pages.delete(pageIndex);
      }
    }
    for (const pageIndex of [...this.inFlight]) {
      if (pageIndex >= startPage) {
        this.inFlight.delete(pageIndex);
      }
    }
  }

  public invalidateAll(): void {
    this.pages.clear();
    this.inFlight.clear();
  }

  public get cachedPageCount(): number {
    return this.pages.size;
  }

  private putPage(pageIndex: number, rows: readonly LogEntry[]): void {
    if (this.pages.has(pageIndex)) {
      this.pages.delete(pageIndex);
    }
    this.pages.set(pageIndex, rows);

    while (this.pages.size > this.maxPages) {
      const oldestKey = this.pages.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.pages.delete(oldestKey);
    }
  }
}
