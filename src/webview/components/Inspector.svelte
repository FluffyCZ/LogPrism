<script lang="ts">
  import type { LogPrismStore } from '../stores/logStore.svelte';
  import {
    formatFileSize,
    formatFullTimestamp,
    formatLabel,
    formatSourceLinkChip,
    levelDotClass,
    levelFullLabel,
    levelTextClass,
    segmentRawTextWithLinks,
  } from '../utils/format';
  import JsonTree from './JsonTree.svelte';

  interface Props {
    store: LogPrismStore;
    layout: 'right' | 'bottom';
    paneSize: number;
    onResize: (nextSize: number) => void;
  }

  let { store, layout, paneSize, onResize }: Props = $props();

  let copiedKind = $state<'raw' | 'json' | null>(null);
  let wrapRaw = $state<boolean>(true);
  let isResizing = $state<boolean>(false);

  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  let dragStartCoord = 0;
  let dragStartSize = 0;

  const detail = $derived(store.detail);

  const lineRangeLabel = $derived.by(() => {
    if (detail === null) {
      return '';
    }
    if (detail.lineCount <= 1) {
      return `Line ${detail.lineNumber.toLocaleString('en-US')}`;
    }
    const endLine = detail.lineNumber + detail.lineCount - 1;
    return `Lines ${detail.lineNumber.toLocaleString('en-US')}–${endLine.toLocaleString('en-US')}`;
  });

  const fieldCount = $derived(
    detail?.fields !== null && detail?.fields !== undefined ? Object.keys(detail.fields).length : 0,
  );

  const rawSegments = $derived.by(() => {
    if (detail === null) {
      return [];
    }
    return segmentRawTextWithLinks(detail.raw, detail.sourceLinks);
  });

  async function copyText(text: string, kind: 'raw' | 'json'): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copiedKind = kind;
      if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
      }
      copiedTimer = setTimeout(() => {
        copiedKind = null;
        copiedTimer = null;
      }, 1500);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  }

  function handleResizePointerDown(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    isResizing = true;
    dragStartCoord = layout === 'right' ? event.clientX : event.clientY;
    dragStartSize = paneSize;
    const target = event.currentTarget;
    if (target instanceof HTMLElement) {
      target.setPointerCapture(event.pointerId);
    }
  }

  function handleResizePointerMove(event: PointerEvent): void {
    if (!isResizing) {
      return;
    }
    const currentCoord = layout === 'right' ? event.clientX : event.clientY;
    const delta = dragStartCoord - currentCoord;
    onResize(dragStartSize + delta);
  }

  function handleResizePointerUp(event: PointerEvent): void {
    if (!isResizing) {
      return;
    }
    isResizing = false;
    const target = event.currentTarget;
    if (target instanceof HTMLElement && target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }
  }

  $effect(() => {
    return () => {
      if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
        copiedTimer = null;
      }
    };
  });
</script>

<aside
  aria-label="Log entry inspector"
  style:width={layout === 'right' ? `${paneSize}px` : undefined}
  style:height={layout === 'bottom' ? `${paneSize}px` : undefined}
  class={[
    'relative flex shrink-0 flex-col bg-surface',
    layout === 'right' ? 'min-h-0 border-l border-border' : 'min-w-0 border-t border-border',
  ]}
>
  <!-- Draggable resize handle -->
  <div
    role="separator"
    aria-orientation={layout === 'right' ? 'vertical' : 'horizontal'}
    aria-label="Resize inspector pane"
    onpointerdown={handleResizePointerDown}
    onpointermove={handleResizePointerMove}
    onpointerup={handleResizePointerUp}
    onpointercancel={handleResizePointerUp}
    class={[
      'absolute z-20 transition-colors',
      layout === 'right'
        ? 'top-0 bottom-0 -left-0.5 w-1.5 cursor-col-resize hover:bg-focus/70'
        : '-top-0.5 right-0 left-0 h-1.5 cursor-row-resize hover:bg-focus/70',
      isResizing ? 'bg-focus' : '',
    ]}
  ></div>

  {#if store.detailLoading && detail === null}
    <div class="flex flex-1 items-center justify-center p-4 text-xs text-muted">
      Loading entry details…
    </div>
  {:else if detail !== null}
    <!-- Inspector summary header -->
    <div class="shrink-0 border-b border-border bg-surface-elevated px-3 py-2">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 flex-wrap items-center gap-1.5">
          <span
            class="inline-flex items-center gap-1 rounded-xs border border-border bg-editor-bg px-1.5 py-0.5 font-mono text-[10px] font-bold"
          >
            <span
              class={`h-1.5 w-1.5 rounded-full ${levelDotClass(detail.level)}`}
              aria-hidden="true"
            ></span>
            <span class={levelTextClass(detail.level)}>{levelFullLabel(detail.level)}</span>
          </span>

          <span class="font-mono text-[11px] tabular-nums text-editor-fg">{lineRangeLabel}</span>

          <span
            class="rounded-xs border border-border bg-editor-bg px-1.5 py-0.5 font-mono text-[10px] text-muted"
          >
            {formatLabel(detail.format)}
          </span>

          {#if detail.logger}
            <span
              class="max-w-[160px] truncate rounded-xs border border-border/80 bg-editor-bg px-1.5 py-0.5 font-mono text-[10px] text-muted"
              title={detail.logger}
            >
              {detail.logger}
            </span>
          {/if}
        </div>

        <button
          type="button"
          onclick={() => store.closeInspector()}
          title="Close inspector (Esc)"
          aria-label="Close inspector"
          class="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-xs text-sm text-muted hover:bg-row-hover hover:text-editor-fg focus-visible:outline-1 focus-visible:outline-focus"
        >
          ×
        </button>
      </div>

      <div class="mt-1.5 flex flex-wrap items-center justify-between gap-2">
        <span class="font-mono text-[11px] tabular-nums text-muted">
          {formatFullTimestamp(detail.timestampMs)}
        </span>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            onclick={() => void copyText(detail.raw, 'raw')}
            class="cursor-pointer rounded-xs border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-fg hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus"
          >
            {copiedKind === 'raw' ? 'Copied' : 'Copy Raw'}
          </button>

          {#if detail.fields !== null}
            <button
              type="button"
              onclick={() => void copyText(JSON.stringify(detail.fields, null, 2), 'json')}
              class="cursor-pointer rounded-xs border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-fg hover:bg-secondary-hover focus-visible:outline-1 focus-visible:outline-focus"
            >
              {copiedKind === 'json' ? 'Copied' : 'Copy JSON'}
            </button>
          {/if}
        </div>
      </div>
    </div>

    <!-- Scrollable inspector content -->
    <div class="min-h-0 flex-1 overflow-y-auto">
      <!-- Code Locations -->
      {#if detail.sourceLinks.length > 0}
        <section class="border-b border-border px-3 py-2">
          <div class="mb-1.5 flex items-center justify-between">
            <h2 class="text-[11px] font-semibold text-editor-fg">
              Code Locations
              <span class="ml-1 font-mono font-normal tabular-nums text-muted">
                ({detail.sourceLinks.length})
              </span>
            </h2>
          </div>
          <div class="flex flex-wrap gap-1.5">
            {#each detail.sourceLinks as link (`${link.filePath}:${link.line}:${link.column ?? ''}`)}
              <button
                type="button"
                onclick={() => store.openSourceLink(link.filePath, link.line, link.column)}
                title={`Open ${link.filePath} at line ${link.line}${link.column !== undefined ? `, column ${link.column}` : ''}`}
                class="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-xs border border-border bg-editor-bg px-2 py-0.5 font-mono text-[11px] text-link transition-colors hover:border-focus hover:bg-row-hover hover:text-link-hover focus-visible:outline-1 focus-visible:outline-focus"
              >
                <span class="truncate">{formatSourceLinkChip(link)}</span>
              </button>
            {/each}
          </div>
        </section>
      {/if}

      <!-- Structured Fields / JSON Tree -->
      {#if detail.fields !== null}
        <section class="border-b border-border px-3 py-2">
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <h2 class="text-[11px] font-semibold text-editor-fg">
              Structured Fields
              <span class="ml-1 font-mono font-normal tabular-nums text-muted">
                ({fieldCount})
              </span>
            </h2>
            <span class="text-[10px] text-muted">Hover value to filter</span>
          </div>
          <div class="rounded-xs border border-border/70 bg-editor-bg p-1.5">
            <JsonTree
              data={detail.fields}
              onAddFilter={(key, value) => store.addFieldFilter(key, value)}
            />
          </div>
        </section>
      {/if}

      <!-- Raw Entry / Stack Trace View -->
      <section class="px-3 py-2">
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <h2 class="text-[11px] font-semibold text-editor-fg">
            Raw Entry
            <span class="ml-1 font-mono font-normal tabular-nums text-muted">
              ({formatFileSize(detail.byteLength)})
            </span>
          </h2>
          <button
            type="button"
            onclick={() => (wrapRaw = !wrapRaw)}
            aria-pressed={wrapRaw}
            class={[
              'cursor-pointer rounded-xs border px-1.5 py-0.5 text-[10px] font-medium focus-visible:outline-1 focus-visible:outline-focus',
              wrapRaw
                ? 'pill-active-toggle'
                : 'border-border bg-editor-bg text-muted hover:text-editor-fg',
            ]}
          >
            Wrap
          </button>
        </div>

        <pre
          class={[
            'm-0 overflow-x-auto rounded-xs border border-border/70 bg-editor-bg p-2.5 font-mono text-[11px] leading-[18px] text-editor-fg select-text',
            wrapRaw ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
          ]}>{#each rawSegments as segment (segment.offset)}{#if segment.kind === 'link'}<button
                type="button"
                onclick={() =>
                  store.openSourceLink(
                    segment.link.filePath,
                    segment.link.line,
                    segment.link.column,
                  )}
                title={`Open ${segment.link.filePath}:${segment.link.line}`}
                class="inline cursor-pointer border-0 bg-transparent p-0 font-mono text-[11px] leading-[18px] text-link underline decoration-link/60 underline-offset-2 hover:text-link-hover hover:decoration-link-hover focus-visible:outline-1 focus-visible:outline-focus"
                >{segment.text}</button
              >{:else}{segment.text}{/if}{/each}</pre>
      </section>
    </div>
  {/if}
</aside>
