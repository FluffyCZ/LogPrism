<script lang="ts">
  import { onMount } from 'svelte';
  import { isHostToWebviewMessage } from '../shared/protocol';
  import {
    createEmptyLevelCounts,
    LOG_LEVELS,
    type FileStats,
    type LevelCounts,
    type LogEntry,
    type LogLevel,
  } from '../shared/types';
  import { postToHost } from './vscodeApi';

  const PREVIEW_ROW_COUNT = 50;

  type ViewPhase = 'connecting' | 'loading' | 'ready' | 'error';

  let phase = $state<ViewPhase>('connecting');
  let loadingFileName = $state<string>('');
  let loadingFilePath = $state<string>('');
  let stats = $state.raw<FileStats | null>(null);
  let levelCounts = $state.raw<LevelCounts>(createEmptyLevelCounts());
  let totalMatched = $state<number>(0);
  let rows = $state.raw<readonly LogEntry[]>([]);
  let errorMessage = $state<string>('');
  let errorCode = $state<string | undefined>(undefined);

  const formattedFileSize = $derived.by(() => {
    if (stats === null) {
      return '—';
    }
    const bytes = stats.fileSizeBytes;
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    if (bytes < 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  });

  const formattedEntryCount = $derived(
    stats === null ? '—' : stats.totalEntries.toLocaleString('en-US'),
  );

  const formattedLineCount = $derived(
    stats === null ? '—' : stats.totalLines.toLocaleString('en-US'),
  );

  const formattedLoadTime = $derived(stats === null ? '—' : `${stats.loadTimeMs.toFixed(2)} ms`);

  const displayFileName = $derived(stats?.fileName ?? (loadingFileName || 'LogPrism'));
  const displayFilePath = $derived(stats?.filePath ?? loadingFilePath);

  const activeLevelSummary = $derived.by(() => {
    return LOG_LEVELS.map((level) => ({ level, count: levelCounts[level] })).filter(
      (item) => item.count > 0,
    );
  });

  function formatTimestamp(timestampMs: number | null): string {
    if (timestampMs === null) {
      return '—';
    }
    return new Date(timestampMs).toISOString().replace('T', ' ').replace('Z', '');
  }

  function levelColorClass(level: LogLevel): string {
    switch (level) {
      case 'fatal':
      case 'error':
        return 'text-error-fg';
      case 'warn':
        return 'text-warn-fg';
      case 'info':
        return 'text-info-fg';
      default:
        return 'text-muted';
    }
  }

  function handleWindowMessage(event: MessageEvent<unknown>): void {
    const message = event.data;
    if (!isHostToWebviewMessage(message)) {
      return;
    }

    switch (message.type) {
      case 'fileLoading':
        phase = 'loading';
        loadingFileName = message.fileName;
        loadingFilePath = message.filePath;
        rows = [];
        errorMessage = '';
        errorCode = undefined;
        return;
      case 'fileIndexed':
        phase = 'ready';
        stats = message.stats;
        levelCounts = message.levelCounts;
        totalMatched = message.totalMatched;
        errorMessage = '';
        errorCode = undefined;
        if (message.totalMatched > 0) {
          postToHost({ type: 'fetchRows', startIndex: 0, count: PREVIEW_ROW_COUNT });
        } else {
          rows = [];
        }
        return;
      case 'rowsResult':
        rows = message.rows;
        return;
      case 'fileUpdated':
        stats = message.stats;
        levelCounts = message.levelCounts;
        totalMatched = message.totalMatched;
        if (message.totalMatched > 0) {
          postToHost({ type: 'fetchRows', startIndex: 0, count: PREVIEW_ROW_COUNT });
        } else {
          rows = [];
        }
        return;
      case 'error':
        phase = 'error';
        errorMessage = message.message;
        errorCode = message.code;
        return;
      case 'filterResult':
      case 'rowDetailResult':
      case 'tailModeChanged':
        return;
    }
  }

  function handleOpenRawText(): void {
    postToHost({ type: 'openRawText' });
  }

  function handleReload(): void {
    postToHost({ type: 'reloadFile' });
  }

  onMount(() => {
    postToHost({ type: 'ready' });
  });
</script>

<svelte:window onmessage={handleWindowMessage} />

<div class="flex h-full flex-col bg-editor-bg text-editor-fg">
  <header
    class="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5"
  >
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <h1 class="truncate text-sm font-semibold tracking-tight text-editor-fg">
          {displayFileName}
        </h1>
        <span
          class="shrink-0 rounded bg-badge-bg px-1.5 py-0.5 text-[11px] font-medium text-badge-fg"
        >
          Indexed
        </span>
      </div>
      {#if displayFilePath}
        <p class="mt-0.5 truncate text-xs text-muted" title={displayFilePath}>
          {displayFilePath}
        </p>
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-4">
      {#if stats !== null}
        <dl class="flex items-center gap-4 text-xs tabular-nums">
          <div class="flex items-baseline gap-1.5">
            <dt class="text-muted">Size</dt>
            <dd class="font-medium text-editor-fg">{formattedFileSize}</dd>
          </div>
          <div class="h-3.5 w-px bg-border" aria-hidden="true"></div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-muted">Entries</dt>
            <dd class="font-medium text-editor-fg">{formattedEntryCount}</dd>
          </div>
          <div class="h-3.5 w-px bg-border" aria-hidden="true"></div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-muted">Lines</dt>
            <dd class="font-medium text-editor-fg">{formattedLineCount}</dd>
          </div>
          <div class="h-3.5 w-px bg-border" aria-hidden="true"></div>
          <div class="flex items-baseline gap-1.5">
            <dt class="text-muted">Index time</dt>
            <dd class="font-medium text-editor-fg">{formattedLoadTime}</dd>
          </div>
        </dl>
      {/if}

      <div class="flex items-center gap-2">
        <button
          type="button"
          onclick={handleReload}
          disabled={phase === 'loading'}
          class="cursor-pointer rounded border border-border bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-fg transition-colors hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
        >
          Reload
        </button>
        <button
          type="button"
          onclick={handleOpenRawText}
          class="cursor-pointer rounded bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover focus-visible:outline-1 focus-visible:outline-focus"
        >
          Open Raw Text
        </button>
      </div>
    </div>
  </header>

  {#if phase === 'ready' && activeLevelSummary.length > 0}
    <div
      class="flex flex-wrap items-center gap-2 border-b border-border bg-surface/60 px-4 py-1.5 text-xs tabular-nums"
    >
      {#each activeLevelSummary as item (item.level)}
        <span
          class="inline-flex items-center gap-1.5 rounded border border-border bg-editor-bg px-2 py-0.5"
        >
          <span
            class={`font-mono text-[11px] font-semibold uppercase ${levelColorClass(item.level)}`}
          >
            {item.level}
          </span>
          <span class="text-editor-fg">{item.count.toLocaleString('en-US')}</span>
        </span>
      {/each}
    </div>
  {/if}

  <main class="min-h-0 flex-1 overflow-auto">
    {#if phase === 'connecting' || phase === 'loading'}
      <div class="flex h-full items-center justify-center px-6 text-sm text-muted">
        <span>
          {phase === 'loading' && loadingFileName
            ? `Indexing ${loadingFileName}...`
            : 'Initializing LogPrism...'}
        </span>
      </div>
    {:else if phase === 'error'}
      <div class="p-6">
        <section
          role="alert"
          class="max-w-2xl rounded border border-error-border bg-error-bg p-4 text-sm"
        >
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="font-semibold text-error-fg">Unable to load log file</h2>
            {#if errorCode}
              <span class="font-mono text-xs text-muted">{errorCode}</span>
            {/if}
          </div>
          <p class="mt-1.5 text-editor-fg">{errorMessage}</p>
          <div class="mt-3 flex items-center gap-2">
            <button
              type="button"
              onclick={handleReload}
              class="cursor-pointer rounded border border-border bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-fg hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus"
            >
              Try again
            </button>
            <button
              type="button"
              onclick={handleOpenRawText}
              class="cursor-pointer rounded bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg hover:bg-accent-hover focus-visible:outline-1 focus-visible:outline-focus"
            >
              Open Raw Text
            </button>
          </div>
        </section>
      </div>
    {:else if totalMatched === 0}
      <div class="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p class="text-sm font-medium text-editor-fg">This file is empty.</p>
        <p class="text-xs text-muted">
          Reload after new entries are written, or open the file in the standard text editor.
        </p>
      </div>
    {:else}
      <div class="font-mono text-xs leading-5">
        <ol class="m-0 list-none p-0">
          {#each rows as row (row.entryIndex)}
            <li class="flex items-baseline border-b border-border/40 hover:bg-row-hover">
              <span
                class="w-14 shrink-0 select-none border-r border-border/60 bg-surface/50 px-2.5 py-0.5 text-right tabular-nums text-line-number"
              >
                {row.lineNumber}
              </span>
              <span class="w-44 shrink-0 truncate px-2.5 py-0.5 text-muted tabular-nums">
                {formatTimestamp(row.timestampMs)}
              </span>
              <span
                class={`w-16 shrink-0 px-1.5 py-0.5 text-[11px] font-semibold uppercase ${levelColorClass(row.level)}`}
              >
                {row.level}
              </span>
              <span class="min-w-0 flex-1 truncate px-2 py-0.5 text-editor-fg">
                {#if row.logger}
                  <span class="mr-1.5 text-muted">[{row.logger}]</span>
                {/if}
                {row.message}
              </span>
              {#if row.isMultiline}
                <span
                  class="mr-3 shrink-0 rounded bg-badge-bg px-1.5 py-0.5 text-[10px] font-medium text-badge-fg tabular-nums"
                >
                  +{row.lineCount - 1} lines
                </span>
              {/if}
            </li>
          {/each}
        </ol>
      </div>
    {/if}
  </main>

  {#if phase === 'ready' && stats !== null}
    <footer
      class="flex items-center justify-between border-t border-border bg-surface px-4 py-1.5 text-xs text-muted tabular-nums"
    >
      <span>
        {#if totalMatched > rows.length}
          Showing first {rows.length} of {totalMatched.toLocaleString('en-US')} entries
        {:else}
          Showing all {rows.length} {rows.length === 1 ? 'entry' : 'entries'}
        {/if}
      </span>
      <span>Engine preview</span>
    </footer>
  {/if}
</div>
