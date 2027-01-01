<script lang="ts">
  import type { LogLevel } from '../../shared/types';
  import type { LogPrismStore } from '../stores/logStore.svelte';
  import {
    DISPLAY_LEVELS,
    formatCompactCount,
    formatFileSize,
    formatHistogramLabel,
    levelDotClass,
    levelFullLabel,
    levelTextClass,
  } from '../utils/format';

  interface Props {
    store: LogPrismStore;
  }

  let { store }: Props = $props();

  let searchInputEl = $state<HTMLInputElement | null>(null);
  let searchFocused = $state<boolean>(false);
  let soloedBeforeFirstClick: LogLevel | null = null;

  export function focusSearch(): void {
    searchInputEl?.focus();
    searchInputEl?.select();
  }

  const displayFileName = $derived(store.stats?.fileName ?? (store.loadingFileName || 'LogPrism'));
  const displayFilePath = $derived(store.stats?.filePath ?? store.loadingFilePath);
  const totalEntries = $derived(store.stats?.totalEntries ?? 0);

  const formattedEntriesCounter = $derived.by(() => {
    if (store.stats === null) {
      return '—';
    }
    const matched = store.totalMatched.toLocaleString('en-US');
    const total = totalEntries.toLocaleString('en-US');
    if (store.hasActiveFilters || store.totalMatched !== totalEntries) {
      return `${matched} / ${total} entries`;
    }
    return `${total} ${totalEntries === 1 ? 'entry' : 'entries'}`;
  });

  const formattedFileSize = $derived(
    store.stats === null ? '—' : formatFileSize(store.stats.fileSizeBytes),
  );

  const formattedLoadTime = $derived(
    store.stats === null ? '—' : `${store.stats.loadTimeMs.toFixed(1)} ms`,
  );

  const formattedTimeRangeChip = $derived.by(() => {
    const range = store.timeRange;
    if (range === null) {
      return '';
    }
    const span = Math.max(0, range.endMs - range.startMs);
    return `${formatHistogramLabel(range.startMs, span)} – ${formatHistogramLabel(range.endMs, span)}`;
  });

  const hasChipRow = $derived(store.fieldFilters.length > 0 || store.timeRange !== null);

  const levelPills = $derived.by(() =>
    DISPLAY_LEVELS.map((level) => ({
      level,
      enabled: store.isLevelEnabled(level),
      count: store.getPillCount(level),
      totalCount: store.totalLevelCounts[level],
    })),
  );

  function handleLevelMouseDown(level: LogLevel, event: MouseEvent): void {
    if (event.detail === 1) {
      soloedBeforeFirstClick =
        store.enabledLevels.length === 1 && store.enabledLevels[0] === level ? level : null;
    }
  }

  function handleLevelClick(level: LogLevel, event: MouseEvent): void {
    if (event.shiftKey) {
      store.soloLevel(level);
      return;
    }
    if (event.detail > 1) {
      return;
    }
    store.toggleLevel(level);
  }

  function handleLevelDoubleClick(level: LogLevel): void {
    if (soloedBeforeFirstClick === level) {
      soloedBeforeFirstClick = null;
      store.restoreAllLevels();
      return;
    }
    store.soloLevel(level);
  }

  function handleSearchInput(event: Event): void {
    const target = event.currentTarget;
    if (target instanceof HTMLInputElement) {
      store.setSearchText(target.value);
    }
  }

  function handleSearchKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (store.searchText.length > 0) {
        store.setSearchText('');
      } else {
        searchInputEl?.blur();
      }
      event.stopPropagation();
    }
  }
</script>

<header class="shrink-0 border-b border-border bg-surface text-xs select-none">
  <!-- Row 1: File identity, counts, live tail, and quick actions -->
  <div
    class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5"
  >
    <div class="flex min-w-0 items-center gap-2">
      <h1
        class="truncate text-[13px] font-semibold tracking-tight text-editor-fg"
        title={displayFilePath}
      >
        {displayFileName}
      </h1>

      {#if store.stats !== null}
        <span class="h-3 w-px shrink-0 bg-border" aria-hidden="true"></span>
        <span class="shrink-0 font-mono text-[11px] tabular-nums text-editor-fg">
          {formattedEntriesCounter}
        </span>
        <span class="hidden h-3 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true"></span>
        <span class="hidden shrink-0 font-mono text-[11px] tabular-nums text-muted sm:inline">
          {formattedFileSize}
        </span>
        <span
          class="hidden shrink-0 rounded-xs border border-border bg-editor-bg px-1.5 py-px font-mono text-[10px] tabular-nums text-muted md:inline-block"
          title="Initial streaming index time"
        >
          {formattedLoadTime}
        </span>
      {/if}

      {#if store.isFiltering}
        <span class="shrink-0 font-mono text-[10px] text-muted">Filtering…</span>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        onclick={() => store.toggleTailMode()}
        disabled={store.phase !== 'ready'}
        aria-pressed={store.tailEnabled}
        title={store.tailEnabled
          ? store.tailFollowPinned
            ? 'Following live updates (click to pause)'
            : 'Live tail active, auto-scroll paused (click to disable)'
          : 'Follow live file updates'}
        class={[
          'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-xs border px-2 text-[11px] font-medium transition-colors focus-visible:outline-1 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-45',
          store.tailEnabled
            ? 'border-live/60 bg-live/12 text-editor-fg'
            : 'border-border bg-editor-bg text-muted hover:bg-row-hover hover:text-editor-fg',
        ]}
      >
        <span
          class={[
            'h-1.5 w-1.5 rounded-full',
            store.tailEnabled
              ? store.tailFollowPinned
                ? 'bg-live live-pulse'
                : 'bg-level-warn'
              : 'bg-muted/60',
          ]}
          aria-hidden="true"
        ></span>
        <span>Follow</span>
      </button>

      <button
        type="button"
        onclick={() => store.reloadFile()}
        disabled={store.phase === 'loading'}
        title="Reload and re-index file"
        class="inline-flex h-6 cursor-pointer items-center gap-1 rounded-xs border border-border bg-secondary px-2 text-[11px] font-medium text-secondary-fg transition-colors hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-45"
      >
        <svg class="h-3 w-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path
            d="M13.451 5.609l-.579-.939-1.068.812-.076.094c-.335.415-.927 1.341-1.124 2.876l-.021.165.033.163.071.345c0 1.654-1.346 3-3 3-.795 0-1.545-.311-2.107-.868-.563-.567-.873-1.317-.873-2.111 0-1.431 1.007-2.632 2.351-2.929v2.924l2.528-2.045L7.051 4.9V2.98C4.645 3.314 2.79 5.383 2.79 7.878c0 1.335.52 2.591 1.464 3.536a4.968 4.968 0 003.536 1.464c2.757 0 5-2.243 5-5a4.977 4.977 0 00-.339-1.812l1-.457z"
          />
        </svg>
        <span>Reload</span>
      </button>

      <button
        type="button"
        onclick={() => store.openRawText()}
        title="Open in default VS Code text editor"
        class="inline-flex h-6 cursor-pointer items-center gap-1 rounded-xs border border-border bg-secondary px-2 text-[11px] font-medium text-secondary-fg transition-colors hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus"
      >
        <span>Open Raw Text</span>
      </button>
    </div>
  </div>

  <!-- Row 2: Search input + Interactive Level Filter Pills -->
  <div class="flex flex-wrap items-center gap-2 px-3 py-1.5">
    <div class="relative min-w-[210px] flex-1 basis-[240px] max-w-[420px]">
      <div
        class={[
          'flex h-6 items-center rounded-xs border bg-input-bg px-1.5',
          store.regexError !== undefined
            ? 'border-error-border'
            : searchFocused
              ? 'border-focus'
              : 'border-input-border',
        ]}
      >
        <svg
          class="mr-1.5 h-3.5 w-3.5 shrink-0 text-muted"
          viewBox="0 0 16 16"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            d="M11.742 10.344a6.5 6.5 0 10-1.397 1.398h-.001l3.85 3.85a1 1 0 001.415-1.414l-3.85-3.85zm-5.242.656a4.5 4.5 0 110-9 4.5 4.5 0 010 9z"
          />
        </svg>

        <input
          bind:this={searchInputEl}
          type="text"
          value={store.searchText}
          oninput={handleSearchInput}
          onkeydown={handleSearchKeyDown}
          onfocus={() => (searchFocused = true)}
          onblur={() => (searchFocused = false)}
          placeholder="Search logs..."
          aria-label="Search logs"
          spellcheck="false"
          autocomplete="off"
          class="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-input-fg placeholder:text-input-placeholder focus:outline-none"
        />

        {#if store.searchText.length === 0 && !searchFocused}
          <kbd
            class="mr-1 hidden rounded-xs border border-border px-1 font-mono text-[10px] leading-4 text-muted sm:inline-block"
          >
            /
          </kbd>
        {/if}

        {#if store.searchText.length > 0}
          <button
            type="button"
            onclick={() => store.setSearchText('')}
            title="Clear search"
            aria-label="Clear search"
            class="mr-0.5 flex h-4 w-4 cursor-pointer items-center justify-center rounded-xs text-muted hover:bg-row-hover hover:text-editor-fg"
          >
            ×
          </button>
        {/if}

        <div class="ml-0.5 flex items-center gap-0.5 border-l border-border/70 pl-1">
          <button
            type="button"
            onclick={() => store.toggleSearchCaseSensitive()}
            aria-pressed={store.searchCaseSensitive}
            title="Match Case (Aa)"
            class={[
              'h-[18px] cursor-pointer rounded-xs border px-1 font-mono text-[10px] font-semibold leading-none transition-colors focus-visible:outline-1 focus-visible:outline-focus',
              store.searchCaseSensitive
                ? 'pill-active-toggle'
                : 'border-transparent text-muted hover:bg-row-hover hover:text-editor-fg',
            ]}
          >
            Aa
          </button>
          <button
            type="button"
            onclick={() => store.toggleSearchIsRegex()}
            aria-pressed={store.searchIsRegex}
            title="Use Regular Expression (.*)"
            class={[
              'h-[18px] cursor-pointer rounded-xs border px-1 font-mono text-[10px] font-semibold leading-none transition-colors focus-visible:outline-1 focus-visible:outline-focus',
              store.searchIsRegex
                ? 'pill-active-toggle'
                : 'border-transparent text-muted hover:bg-row-hover hover:text-editor-fg',
            ]}
          >
            .*
          </button>
        </div>
      </div>

      {#if store.regexError !== undefined}
        <p
          role="alert"
          class="mt-1 truncate rounded-xs border border-error-border bg-error-bg px-1.5 py-0.5 font-mono text-[10px] text-error-fg"
          title={store.regexError}
        >
          Regex error: {store.regexError}
        </p>
      {/if}
    </div>

    <!-- Level Filter Pills -->
    <div
      class="flex flex-wrap items-center gap-1"
      role="group"
      aria-label="Filter by log level (click to toggle, Shift+click or double-click to isolate)"
    >
      {#each levelPills as pill (pill.level)}
        <button
          type="button"
          onmousedown={(event) => handleLevelMouseDown(pill.level, event)}
          onclick={(event) => handleLevelClick(pill.level, event)}
          ondblclick={() => handleLevelDoubleClick(pill.level)}
          aria-pressed={pill.enabled}
          title={`${levelFullLabel(pill.level)}: ${pill.count.toLocaleString('en-US')} shown (${pill.totalCount.toLocaleString('en-US')} total). Click to toggle, Shift+Click or double-click to solo.`}
          class={[
            'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-xs border px-1.5 font-mono text-[10px] tabular-nums transition-opacity focus-visible:outline-1 focus-visible:outline-focus',
            pill.enabled
              ? 'border-border bg-editor-bg text-editor-fg hover:bg-row-hover'
              : 'border-border/50 bg-transparent text-muted opacity-45 hover:opacity-75',
          ]}
        >
          <span
            class={`h-1.5 w-1.5 shrink-0 rounded-full ${levelDotClass(pill.level)}`}
            aria-hidden="true"
          ></span>
          <span class={`font-semibold ${pill.enabled ? levelTextClass(pill.level) : 'text-muted'}`}>
            {levelFullLabel(pill.level)}
          </span>
          <span class="text-muted">{formatCompactCount(pill.count)}</span>
        </button>
      {/each}

      {#if store.hasActiveFilters}
        <button
          type="button"
          onclick={() => store.clearAllFilters()}
          class="ml-1 inline-flex h-6 cursor-pointer items-center rounded-xs border border-border bg-editor-bg px-2 text-[11px] font-medium text-editor-fg hover:bg-row-hover focus-visible:outline-1 focus-visible:outline-focus"
        >
          Clear Filters
        </button>
      {/if}
    </div>
  </div>

  <!-- Row 3: Active Field Filters & Time Range Chips -->
  {#if hasChipRow}
    <div
      class="flex flex-wrap items-center gap-1.5 border-t border-border/60 bg-editor-bg/40 px-3 py-1"
    >
      <span class="text-[10px] font-medium text-muted">Active:</span>

      {#if store.timeRange !== null}
        <span
          class="inline-flex items-center gap-1 rounded-xs border border-focus/70 bg-surface px-1.5 py-0.5 font-mono text-[10px] text-editor-fg"
        >
          <span class="text-muted">time:</span>
          <span class="tabular-nums">{formattedTimeRangeChip}</span>
          <button
            type="button"
            onclick={() => store.setTimeRange(null)}
            aria-label="Clear time range filter"
            class="ml-0.5 cursor-pointer text-muted hover:text-editor-fg"
          >
            ×
          </button>
        </span>
      {/if}

      {#each store.fieldFilters as filter, idx (`${filter.key}=${filter.value}`)}
        <span
          class="inline-flex max-w-[260px] items-center gap-1 rounded-xs border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-editor-fg"
        >
          <span class="truncate text-syntax-key">{filter.key}:</span>
          <span class="truncate text-syntax-string" title={filter.value}>{filter.value}</span>
          <button
            type="button"
            onclick={() => store.removeFieldFilter(idx)}
            aria-label={`Remove filter ${filter.key}:${filter.value}`}
            class="ml-0.5 shrink-0 cursor-pointer text-muted hover:text-editor-fg"
          >
            ×
          </button>
        </span>
      {/each}
    </div>
  {/if}
</header>
