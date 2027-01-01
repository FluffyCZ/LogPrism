<script lang="ts">
  import type { LogEntry } from '../../shared/types';
  import type { LogPrismStore } from '../stores/logStore.svelte';
  import {
    formatCompactTime,
    formatDeltaMs,
    formatFullTimestamp,
    isSlowDelta,
    levelRowTintClass,
    levelShortLabel,
    levelTextClass,
  } from '../utils/format';

  interface Props {
    store: LogPrismStore;
  }

  let { store }: Props = $props();

  const ROW_HEIGHT = 26;
  const OVERSCAN = 14;
  // Cap physical DOM scroll height to stay well under Chromium's ~16.7M px layout ceiling.
  const MAX_VIRTUAL_HEIGHT = 12_000_000;

  let scrollEl = $state<HTMLDivElement | null>(null);
  let viewportHeight = $state<number>(480);
  let scrollTop = $state<number>(0);

  let programmaticScroll = false;
  let lastFilterVersion = -1;
  let lastTailUpdateSeq = -1;

  const totalRows = $derived(store.totalMatched);
  const rawTotalHeight = $derived(totalRows * ROW_HEIGHT);
  const virtualHeight = $derived(Math.min(rawTotalHeight, MAX_VIRTUAL_HEIGHT));

  const maxRawScrollTop = $derived(Math.max(0, rawTotalHeight - viewportHeight));
  const maxVirtualScrollTop = $derived(Math.max(0, virtualHeight - viewportHeight));

  const logicalScrollTop = $derived.by(() => {
    if (rawTotalHeight <= MAX_VIRTUAL_HEIGHT) {
      return scrollTop;
    }
    if (maxVirtualScrollTop <= 0) {
      return 0;
    }
    return (scrollTop / maxVirtualScrollTop) * maxRawScrollTop;
  });

  const visibleStart = $derived.by(() => {
    if (totalRows === 0) {
      return 0;
    }
    return Math.max(0, Math.floor(logicalScrollTop / ROW_HEIGHT) - OVERSCAN);
  });

  const visibleEnd = $derived.by(() => {
    if (totalRows === 0) {
      return -1;
    }
    return Math.min(
      totalRows - 1,
      Math.ceil((logicalScrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
    );
  });

  interface VisibleRowItem {
    readonly idx: number;
    readonly row: LogEntry | undefined;
    readonly selected: boolean;
    readonly deltaText: string;
    readonly slowDelta: boolean;
  }

  const visibleRows = $derived.by((): readonly VisibleRowItem[] => {
    const items: VisibleRowItem[] = [];
    for (let idx = visibleStart; idx <= visibleEnd; idx += 1) {
      const row = store.getRow(idx);
      const selected = store.selectedFilteredIndex === idx;
      const deltaText = row !== undefined ? formatDeltaMs(row.deltaMs) : '';
      const slowDelta =
        row !== undefined ? isSlowDelta(row.deltaMs, store.slowDeltaThresholdMs) : false;
      items.push({ idx, row, selected, deltaText, slowDelta });
    }
    return items;
  });

  function handleRowKeyDown(idx: number, event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      store.selectRow(idx);
    }
  }

  const layerOffsetY = $derived(scrollTop + (visibleStart * ROW_HEIGHT - logicalScrollTop));

  export function scrollToIndex(filteredIndex: number): void {
    const el = scrollEl;
    if (el === null || totalRows === 0) {
      return;
    }
    const clamped = Math.max(0, Math.min(totalRows - 1, filteredIndex));
    const rowTop = clamped * ROW_HEIGHT;
    const rowBottom = rowTop + ROW_HEIGHT;

    let targetLogicalTop = logicalScrollTop;
    if (rowTop < logicalScrollTop) {
      targetLogicalTop = rowTop;
    } else if (rowBottom > logicalScrollTop + viewportHeight) {
      targetLogicalTop = rowBottom - viewportHeight;
    } else {
      return;
    }

    const nextPhysicalTop =
      rawTotalHeight <= MAX_VIRTUAL_HEIGHT || maxRawScrollTop <= 0
        ? targetLogicalTop
        : (targetLogicalTop / maxRawScrollTop) * maxVirtualScrollTop;

    setScrollTopProgrammatically(nextPhysicalTop);
  }

  export function scrollToBottom(): void {
    const el = scrollEl;
    if (el === null) {
      return;
    }
    setScrollTopProgrammatically(Math.max(0, virtualHeight - viewportHeight));
  }

  function setScrollTopProgrammatically(nextTop: number): void {
    const el = scrollEl;
    if (el === null) {
      return;
    }
    programmaticScroll = true;
    el.scrollTop = nextTop;
    scrollTop = el.scrollTop;
    requestAnimationFrame(() => {
      programmaticScroll = false;
    });
  }

  function handleScroll(): void {
    const el = scrollEl;
    if (el === null) {
      return;
    }
    scrollTop = el.scrollTop;

    if (!programmaticScroll && store.tailEnabled) {
      const distanceFromBottom = el.scrollHeight - el.clientHeight - el.scrollTop;
      if (distanceFromBottom > ROW_HEIGHT * 2.5) {
        store.setTailFollowPinned(false);
      } else if (distanceFromBottom <= ROW_HEIGHT * 1.5) {
        store.setTailFollowPinned(true);
      }
    }
  }

  // Track viewport container height cleanly with ResizeObserver
  $effect(() => {
    const el = scrollEl;
    if (el === null) {
      return;
    }
    viewportHeight = Math.max(ROW_HEIGHT, el.clientHeight);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        viewportHeight = Math.max(ROW_HEIGHT, Math.floor(entry.contentRect.height));
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  });

  // Reset scroll to top on new file index or filter change
  $effect(() => {
    const fv = store.filterVersion;
    if (fv !== lastFilterVersion) {
      lastFilterVersion = fv;
      if (scrollEl !== null) {
        setScrollTopProgrammatically(0);
      }
    }
  });

  // Auto-scroll to bottom when live tail receives updates while pinned
  $effect(() => {
    const seq = store.tailUpdateSeq;
    const pinned = store.tailFollowPinned;
    const enabled = store.tailEnabled;
    void totalRows;
    if (seq !== lastTailUpdateSeq) {
      lastTailUpdateSeq = seq;
      if (enabled && pinned && scrollEl !== null && totalRows > 0) {
        requestAnimationFrame(() => {
          if (store.tailEnabled && store.tailFollowPinned) {
            scrollToBottom();
          }
        });
      }
    }
  });

  // Hydrate visible + prefetch pages on demand
  $effect(() => {
    void store.filterVersion;
    if (store.phase === 'ready' && totalRows > 0 && visibleEnd >= visibleStart) {
      store.ensureRangeLoaded(visibleStart, visibleEnd);
    }
  });
</script>

<div class="relative flex min-h-0 min-w-0 flex-1 flex-col bg-editor-bg">
  <!-- Sticky column header -->
  <div
    class="flex h-6 shrink-0 items-center border-b border-border bg-surface font-mono text-[10px] font-semibold tracking-wide text-muted uppercase select-none"
    role="row"
  >
    <div class="w-[62px] shrink-0 border-r border-border/50 px-2 text-right">#</div>
    <div class="w-[104px] shrink-0 border-r border-border/50 px-2">Time (UTC)</div>
    <div class="w-[74px] shrink-0 border-r border-border/50 px-2 text-right">Δt</div>
    <div class="w-[52px] shrink-0 border-r border-border/50 px-1.5 text-center">Lvl</div>
    <div class="min-w-0 flex-1 px-2.5">Message</div>
  </div>

  {#if totalRows === 0}
    <div class="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      {#if store.hasActiveFilters}
        <p class="text-sm font-medium text-editor-fg">No log entries match your active filters.</p>
        <p class="text-xs text-muted">
          Adjust the level pills, search text, field filters, or histogram zoom window.
        </p>
        <button
          type="button"
          onclick={() => store.clearAllFilters()}
          class="mt-1 cursor-pointer rounded-xs border border-border bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-fg hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus"
        >
          Clear Filters
        </button>
      {:else}
        <p class="text-sm font-medium text-editor-fg">This log file is empty.</p>
        <p class="text-xs text-muted">
          Enable Follow to stream new lines as they arrive, or reload the file.
        </p>
      {/if}
    </div>
  {:else}
    <!-- Virtualized scroll viewport -->
    <div
      bind:this={scrollEl}
      onscroll={handleScroll}
      role="grid"
      aria-label="Log entries"
      aria-rowcount={totalRows}
      tabindex="0"
      class="min-h-0 flex-1 overflow-y-auto overflow-x-hidden focus:outline-none"
    >
      <div class="relative w-full" style:height={`${virtualHeight}px`}>
        <div
          class="absolute top-0 right-0 left-0 will-change-transform"
          style:transform={`translate3d(0, ${layerOffsetY}px, 0)`}
        >
          {#each visibleRows as item (item.idx)}
            {#if item.row === undefined}
              <!-- Subtle skeleton row while page hydrates -->
              <div
                style:height={`${ROW_HEIGHT}px`}
                class={[
                  'flex items-center border-b border-border/30 font-mono text-xs',
                  item.selected ? 'row-selected' : '',
                ]}
                aria-busy="true"
              >
                <div class="w-[62px] shrink-0 px-2">
                  <div class="ml-auto h-2.5 w-8 rounded-xs bg-border/40"></div>
                </div>
                <div class="w-[104px] shrink-0 px-2">
                  <div class="h-2.5 w-16 rounded-xs bg-border/40"></div>
                </div>
                <div class="w-[74px] shrink-0 px-2">
                  <div class="ml-auto h-2.5 w-10 rounded-xs bg-border/30"></div>
                </div>
                <div class="w-[52px] shrink-0 px-1.5">
                  <div class="mx-auto h-2.5 w-7 rounded-xs bg-border/40"></div>
                </div>
                <div class="min-w-0 flex-1 px-2.5">
                  <div
                    class="h-2.5 rounded-xs bg-border/35"
                    style:width={`${45 + ((item.idx * 17) % 40)}%`}
                  ></div>
                </div>
              </div>
            {:else}
              <div
                role="row"
                tabindex={item.selected ? 0 : -1}
                aria-rowindex={item.idx + 1}
                aria-selected={item.selected}
                onclick={() => store.selectRow(item.idx)}
                onkeydown={(event) => handleRowKeyDown(item.idx, event)}
                style:height={`${ROW_HEIGHT}px`}
                class={[
                  'flex cursor-pointer items-center border-b border-border/35 font-mono text-[12px] leading-none transition-none focus-visible:outline-1 focus-visible:outline-focus',
                  item.selected
                    ? 'row-selected'
                    : `${levelRowTintClass(item.row.level)} hover:bg-row-hover`,
                ]}
              >
                <!-- Line number -->
                <div
                  class="w-[62px] shrink-0 select-none border-r border-border/30 px-2 text-right text-[11px] tabular-nums text-line-number"
                >
                  {item.row.lineNumber}
                </div>

                <!-- Compact timestamp -->
                <div
                  class="w-[104px] shrink-0 truncate border-r border-border/30 px-2 text-[11px] tabular-nums text-muted"
                  title={formatFullTimestamp(item.row.timestampMs)}
                >
                  {formatCompactTime(item.row.timestampMs)}
                </div>

                <!-- Delta time -->
                <div
                  class="flex w-[74px] shrink-0 items-center justify-end border-r border-border/30 px-2 text-[10px] tabular-nums"
                  title={item.row.deltaMs !== null
                    ? `Time since previous matched entry: ${item.deltaText}`
                    : undefined}
                >
                  {#if item.deltaText}
                    <span
                      class={[
                        'truncate rounded-xs px-1 py-0.5',
                        item.slowDelta ? 'delta-slow font-medium' : 'text-muted',
                      ]}
                    >
                      {item.deltaText}
                    </span>
                  {/if}
                </div>

                <!-- Level badge -->
                <div
                  class="flex w-[52px] shrink-0 items-center justify-center border-r border-border/30 px-1"
                >
                  <span
                    class={`text-[10px] font-bold tracking-wider ${levelTextClass(item.row.level)}`}
                  >
                    {levelShortLabel(item.row.level)}
                  </span>
                </div>

                <!-- Logger + Message + Fold/JSON badges -->
                <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden px-2.5">
                  {#if item.row.logger}
                    <span
                      class="max-w-[140px] shrink-0 truncate rounded-xs border border-border/80 bg-surface px-1 py-0.5 text-[10px] text-muted"
                      title={item.row.logger}
                    >
                      {item.row.logger}
                    </span>
                  {/if}

                  <span class="min-w-0 flex-1 truncate text-editor-fg">
                    {item.row.message}
                  </span>

                  {#if item.row.hasStructuredData}
                    <span
                      class="shrink-0 rounded-xs border border-border/80 bg-surface px-1 py-0.5 text-[10px] leading-none text-muted"
                      title="Contains structured fields"
                    >
                      {'{}'}
                    </span>
                  {/if}

                  {#if item.row.isMultiline && item.row.lineCount > 1}
                    <span
                      class="shrink-0 rounded-xs bg-badge-bg px-1.5 py-0.5 text-[10px] leading-none font-medium tabular-nums text-badge-fg"
                      title={`${item.row.lineCount} lines total`}
                    >
                      +{item.row.lineCount - 1}
                      {item.row.lineCount - 1 === 1 ? 'line' : 'lines'}
                    </span>
                  {/if}
                </div>
              </div>
            {/if}
          {/each}
        </div>
      </div>
    </div>

    <!-- Live tail paused floating pill -->
    {#if store.tailEnabled && !store.tailFollowPinned}
      <div class="pointer-events-none absolute right-4 bottom-3 z-10">
        <button
          type="button"
          onclick={() => store.resumeTailFollow()}
          class="pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-xs border border-focus bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-editor-fg shadow-sm hover:bg-row-hover focus-visible:outline-1 focus-visible:outline-focus"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-level-warn" aria-hidden="true"></span>
          <span>Tail paused · Jump to latest ↓</span>
        </button>
      </div>
    {/if}
  {/if}
</div>
