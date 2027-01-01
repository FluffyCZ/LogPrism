<script lang="ts">
  import { onMount } from 'svelte';
  import FilterBar from './components/FilterBar.svelte';
  import Histogram from './components/Histogram.svelte';
  import Inspector from './components/Inspector.svelte';
  import LogTable from './components/LogTable.svelte';
  import { LogPrismStore } from './stores/logStore.svelte';

  const NARROW_LAYOUT_BREAKPOINT = 760;

  const store = new LogPrismStore();

  let filterBarRef = $state<FilterBar | null>(null);
  let logTableRef = $state<LogTable | null>(null);
  let workspaceEl = $state<HTMLDivElement | null>(null);

  let workspaceWidth = $state<number>(1024);
  let workspaceHeight = $state<number>(600);
  let inspectorWidth = $state<number>(420);
  let inspectorHeight = $state<number>(260);

  const inspectorLayout = $derived<'right' | 'bottom'>(
    workspaceWidth >= NARROW_LAYOUT_BREAKPOINT ? 'right' : 'bottom',
  );

  const inspectorOpen = $derived(store.phase === 'ready' && store.selectedFilteredIndex !== null);

  const clampedInspectorSize = $derived.by(() => {
    if (inspectorLayout === 'right') {
      const maxWidth = Math.max(260, workspaceWidth - 280);
      return Math.max(260, Math.min(maxWidth, inspectorWidth));
    }
    const maxHeight = Math.max(150, workspaceHeight - 160);
    return Math.max(150, Math.min(maxHeight, inspectorHeight));
  });

  function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    return target.isContentEditable;
  }

  function handleWindowMessage(event: MessageEvent<unknown>): void {
    store.handleWindowMessage(event.data);
  }

  function handleWindowKeyDown(event: KeyboardEvent): void {
    if (store.phase !== 'ready') {
      return;
    }

    const typing = isTypingTarget(event.target);

    if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      filterBarRef?.focusSearch();
      return;
    }

    if (event.key === 'Escape' && !typing) {
      if (store.selectedFilteredIndex !== null) {
        event.preventDefault();
        store.closeInspector();
      }
      return;
    }

    if (typing || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'j') {
      event.preventDefault();
      const next = store.moveSelection(1);
      if (next !== null) {
        logTableRef?.scrollToIndex(next);
      }
      return;
    }

    if (event.key === 'ArrowUp' || event.key === 'k') {
      event.preventDefault();
      const next = store.moveSelection(-1);
      if (next !== null) {
        logTableRef?.scrollToIndex(next);
      }
      return;
    }

    if (event.key === 'PageDown' && store.selectedFilteredIndex !== null) {
      event.preventDefault();
      const next = store.moveSelection(15);
      if (next !== null) {
        logTableRef?.scrollToIndex(next);
      }
      return;
    }

    if (event.key === 'PageUp' && store.selectedFilteredIndex !== null) {
      event.preventDefault();
      const next = store.moveSelection(-15);
      if (next !== null) {
        logTableRef?.scrollToIndex(next);
      }
    }
  }

  function handleInspectorResize(nextSize: number): void {
    if (inspectorLayout === 'right') {
      const maxWidth = Math.max(260, workspaceWidth - 280);
      inspectorWidth = Math.max(260, Math.min(maxWidth, Math.round(nextSize)));
    } else {
      const maxHeight = Math.max(150, workspaceHeight - 160);
      inspectorHeight = Math.max(150, Math.min(maxHeight, Math.round(nextSize)));
    }
  }

  $effect(() => {
    const el = workspaceEl;
    if (el === null) {
      return;
    }
    workspaceWidth = el.clientWidth;
    workspaceHeight = el.clientHeight;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        workspaceWidth = Math.floor(entry.contentRect.width);
        workspaceHeight = Math.floor(entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  });

  onMount(() => {
    store.init();
    return () => {
      store.dispose();
    };
  });
</script>

<svelte:window onmessage={handleWindowMessage} onkeydown={handleWindowKeyDown} />

<div class="flex h-full flex-col overflow-hidden bg-editor-bg text-editor-fg">
  <FilterBar bind:this={filterBarRef} {store} />

  <Histogram {store} />

  <div
    bind:this={workspaceEl}
    class={[
      'flex min-h-0 flex-1 overflow-hidden',
      inspectorLayout === 'right' ? 'flex-row' : 'flex-col',
    ]}
  >
    {#if store.phase === 'connecting' || store.phase === 'loading'}
      <div class="flex flex-1 items-center justify-center px-6 text-xs text-muted">
        <span class="font-mono">
          {store.phase === 'loading' && store.loadingFileName
            ? `Indexing ${store.loadingFileName}…`
            : 'Initializing LogPrism…'}
        </span>
      </div>
    {:else if store.phase === 'error'}
      <div class="flex-1 overflow-auto p-6">
        <section
          role="alert"
          class="max-w-2xl rounded-xs border border-error-border bg-error-bg p-4 text-xs"
        >
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="text-sm font-semibold text-error-fg">Unable to load log file</h2>
            {#if store.errorCode}
              <span class="font-mono text-[11px] text-muted">{store.errorCode}</span>
            {/if}
          </div>
          <p class="mt-1.5 text-editor-fg">{store.errorMessage}</p>
          <div class="mt-3 flex items-center gap-2">
            <button
              type="button"
              onclick={() => store.reloadFile()}
              class="cursor-pointer rounded-xs border border-border bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-fg hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus"
            >
              Try again
            </button>
            <button
              type="button"
              onclick={() => store.openRawText()}
              class="cursor-pointer rounded-xs bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg hover:bg-accent-hover focus-visible:outline-1 focus-visible:outline-focus"
            >
              Open Raw Text
            </button>
          </div>
        </section>
      </div>
    {:else}
      <LogTable bind:this={logTableRef} {store} />

      {#if inspectorOpen}
        <Inspector
          {store}
          layout={inspectorLayout}
          paneSize={clampedInspectorSize}
          onResize={handleInspectorResize}
        />
      {/if}
    {/if}
  </div>

  {#if store.phase === 'ready' && store.stats !== null}
    <footer
      class="flex h-[22px] shrink-0 items-center justify-between border-t border-border bg-surface px-3 font-mono text-[10px] tabular-nums text-muted select-none"
    >
      <div class="flex items-center gap-3">
        <span>
          {store.totalMatched.toLocaleString('en-US')} / {store.stats.totalEntries.toLocaleString(
            'en-US',
          )} matched
        </span>
        <span class="hidden sm:inline">
          {store.stats.totalLines.toLocaleString('en-US')} lines
        </span>
        {#if store.selectedFilteredIndex !== null}
          <span class="text-editor-fg">
            Row {(store.selectedFilteredIndex + 1).toLocaleString('en-US')}
          </span>
        {/if}
      </div>

      <div class="hidden items-center gap-3 md:flex">
        <span>/ Search</span>
        <span>↑↓ / j k Navigate</span>
        <span>Shift+Click Solo level</span>
        <span>Esc Close inspector</span>
      </div>
    </footer>
  {/if}
</div>
