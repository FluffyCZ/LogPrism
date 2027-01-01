<script lang="ts">
  import { onMount } from 'svelte';
  import type { HistogramBucket, LogLevel } from '../../shared/types';
  import type { LogPrismStore } from '../stores/logStore.svelte';
  import {
    DISPLAY_LEVELS,
    formatFullTimestamp,
    formatHistogramLabel,
    levelDotClass,
    levelFullLabel,
  } from '../utils/format';

  interface Props {
    store: LogPrismStore;
  }

  let { store }: Props = $props();

  // Stacking order bottom-to-top so FATAL/ERROR/WARN sit anchored at the base and jump out immediately.
  const STACK_ORDER: readonly LogLevel[] = [
    'fatal',
    'error',
    'warn',
    'info',
    'debug',
    'trace',
    'unknown',
  ];

  const CANVAS_HEIGHT = 76;
  const PAD_TOP = 6;
  const PAD_BOTTOM = 18;
  const PAD_X = 8;

  let collapsed = $state<boolean>(false);
  let containerEl = $state<HTMLDivElement | null>(null);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let canvasWidth = $state<number>(0);
  let themeTick = $state<number>(0);

  let hoveredIndex = $state<number | null>(null);
  let hoverClientX = $state<number>(0);

  let isDragging = $state<boolean>(false);
  let dragStartX = $state<number>(0);
  let dragCurrentX = $state<number>(0);

  const buckets = $derived(store.histogram);

  const timeSpanLabel = $derived.by(() => {
    const first = buckets[0];
    const last = buckets[buckets.length - 1];
    if (first === undefined || last === undefined) {
      return '';
    }
    const span = Math.max(0, last.endMs - first.startMs);
    if (span === 0) {
      return formatHistogramLabel(first.startMs, 0);
    }
    return `${formatHistogramLabel(first.startMs, span)} — ${formatHistogramLabel(last.endMs, span)}`;
  });

  const hoveredBucket = $derived.by((): HistogramBucket | null => {
    if (hoveredIndex === null) {
      return null;
    }
    return buckets[hoveredIndex] ?? null;
  });

  const tooltipLeftPx = $derived.by(() => {
    const tooltipWidth = 220;
    const maxLeft = Math.max(8, canvasWidth - tooltipWidth - 8);
    return Math.max(8, Math.min(maxLeft, hoverClientX - tooltipWidth / 2));
  });

  interface ThemePalette {
    readonly levels: Readonly<Record<LogLevel, string>>;
    readonly gridLine: string;
    readonly axisText: string;
    readonly selectionFill: string;
    readonly selectionStroke: string;
    readonly hoverFill: string;
  }

  function readCssColor(styles: CSSStyleDeclaration, ...vars: readonly string[]): string {
    for (const varName of vars) {
      const val = styles.getPropertyValue(varName).trim();
      if (val.length > 0) {
        return val;
      }
    }
    return 'currentColor';
  }

  function resolveThemePalette(): ThemePalette {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    const pick = (...vars: readonly string[]): string => {
      const fromBody = readCssColor(bodyStyle, ...vars);
      if (fromBody !== 'currentColor') {
        return fromBody;
      }
      return readCssColor(rootStyle, ...vars);
    };

    const errorColor = pick(
      '--vscode-editorError-foreground',
      '--vscode-charts-red',
      '--vscode-errorForeground',
    );
    const fatalColor = pick('--vscode-charts-purple', '--vscode-editorError-foreground');
    const warnColor = pick('--vscode-editorWarning-foreground', '--vscode-charts-yellow');
    const infoColor = pick('--vscode-editorInfo-foreground', '--vscode-charts-blue');
    const debugColor = pick(
      '--vscode-charts-green',
      '--vscode-terminal-ansiCyan',
      '--vscode-descriptionForeground',
    );
    const traceColor = pick('--vscode-descriptionForeground', '--vscode-editor-foreground');
    const unknownColor = pick(
      '--vscode-disabledForeground',
      '--vscode-descriptionForeground',
      '--vscode-editor-foreground',
    );

    return {
      levels: {
        fatal: fatalColor,
        error: errorColor,
        warn: warnColor,
        info: infoColor,
        debug: debugColor,
        trace: traceColor,
        unknown: unknownColor,
      },
      gridLine: pick(
        '--vscode-panel-border',
        '--vscode-widget-border',
        '--vscode-descriptionForeground',
      ),
      axisText: pick('--vscode-descriptionForeground', '--vscode-editor-foreground'),
      selectionFill: pick(
        '--vscode-editor-selectionBackground',
        '--vscode-list-inactiveSelectionBackground',
        '--vscode-focusBorder',
      ),
      selectionStroke: pick('--vscode-focusBorder', '--vscode-editorInfo-foreground'),
      hoverFill: pick('--vscode-list-hoverBackground', '--vscode-editor-selectionBackground'),
    };
  }

  function bucketIndexAtX(localX: number): number | null {
    const count = buckets.length;
    if (count === 0 || canvasWidth <= PAD_X * 2) {
      return null;
    }
    const plotWidth = canvasWidth - PAD_X * 2;
    const rel = localX - PAD_X;
    if (rel < 0 || rel > plotWidth) {
      return null;
    }
    const idx = Math.floor((rel / plotWidth) * count);
    return Math.max(0, Math.min(count - 1, idx));
  }

  function drawHistogram(): void {
    const canvas = canvasEl;
    if (canvas === null || canvasWidth <= 0) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) {
      return;
    }

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const targetW = Math.round(canvasWidth * dpr);
    const targetH = Math.round(CANVAS_HEIGHT * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasWidth, CANVAS_HEIGHT);

    const palette = resolveThemePalette();
    const plotWidth = Math.max(1, canvasWidth - PAD_X * 2);
    const plotHeight = CANVAS_HEIGHT - PAD_TOP - PAD_BOTTOM;
    const baselineY = PAD_TOP + plotHeight;

    // Subtle baseline & midpoint guide
    ctx.save();
    ctx.strokeStyle = palette.gridLine;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(PAD_X, Math.floor(baselineY) + 0.5);
    ctx.lineTo(PAD_X + plotWidth, Math.floor(baselineY) + 0.5);
    ctx.stroke();

    ctx.globalAlpha = 0.2;
    ctx.beginPath();
    ctx.moveTo(PAD_X, Math.floor(PAD_TOP + plotHeight * 0.5) + 0.5);
    ctx.lineTo(PAD_X + plotWidth, Math.floor(PAD_TOP + plotHeight * 0.5) + 0.5);
    ctx.stroke();
    ctx.restore();

    const count = buckets.length;
    if (count === 0) {
      ctx.save();
      ctx.fillStyle = palette.axisText;
      ctx.font = '11px var(--vscode-editor-font-family, monospace)';
      ctx.textAlign = 'center';
      ctx.fillText(
        'No matching timestamped entries',
        canvasWidth / 2,
        PAD_TOP + plotHeight / 2 + 4,
      );
      ctx.restore();
      return;
    }

    let maxTotal = 0;
    for (const bucket of buckets) {
      if (bucket.total > maxTotal) {
        maxTotal = bucket.total;
      }
    }
    if (maxTotal <= 0) {
      maxTotal = 1;
    }

    const slotWidth = plotWidth / count;
    const barGap = slotWidth >= 5 ? 1 : slotWidth >= 3 ? 0.5 : 0;
    const barWidth = Math.max(1, slotWidth - barGap);

    // Hovered column highlight
    if (hoveredIndex !== null && !isDragging) {
      const colX = PAD_X + hoveredIndex * slotWidth;
      ctx.save();
      ctx.fillStyle = palette.hoverFill;
      ctx.globalAlpha = 0.5;
      ctx.fillRect(colX, PAD_TOP, slotWidth, plotHeight);
      ctx.restore();
    }

    // Stacked bars
    for (let i = 0; i < count; i += 1) {
      const bucket = buckets[i];
      if (bucket === undefined || bucket.total <= 0) {
        continue;
      }
      const x = PAD_X + i * slotWidth + barGap * 0.5;
      const totalBarHeight = Math.max(2, (bucket.total / maxTotal) * plotHeight);
      let cursorY = baselineY;

      for (const level of STACK_ORDER) {
        const levelCount = bucket.counts[level];
        if (levelCount <= 0) {
          continue;
        }
        let segHeight = (levelCount / bucket.total) * totalBarHeight;
        // Keep fatal/error/warn slivers visibly crisp even when diluted by huge info volume
        if ((level === 'fatal' || level === 'error' || level === 'warn') && segHeight < 2) {
          segHeight = 2;
        }
        const remaining = cursorY - PAD_TOP;
        if (remaining <= 0) {
          break;
        }
        const clampedHeight = Math.min(remaining, Math.max(0.75, segHeight));
        const y = cursorY - clampedHeight;

        ctx.fillStyle = palette.levels[level];
        ctx.globalAlpha =
          level === 'fatal' || level === 'error'
            ? 0.95
            : level === 'warn'
              ? 0.9
              : level === 'info'
                ? 0.65
                : 0.45;
        ctx.fillRect(x, y, barWidth, clampedHeight);
        cursorY = y;
      }
    }
    ctx.globalAlpha = 1;

    // Brush selection overlay
    if (isDragging) {
      const selStart = Math.max(PAD_X, Math.min(dragStartX, dragCurrentX));
      const selEnd = Math.min(PAD_X + plotWidth, Math.max(dragStartX, dragCurrentX));
      const selWidth = Math.max(1, selEnd - selStart);

      ctx.save();
      ctx.fillStyle = palette.selectionFill;
      ctx.globalAlpha = 0.42;
      ctx.fillRect(selStart, PAD_TOP, selWidth, plotHeight);

      ctx.strokeStyle = palette.selectionStroke;
      ctx.globalAlpha = 0.95;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.floor(selStart) + 0.5, PAD_TOP);
      ctx.lineTo(Math.floor(selStart) + 0.5, baselineY);
      ctx.moveTo(Math.floor(selEnd) + 0.5, PAD_TOP);
      ctx.lineTo(Math.floor(selEnd) + 0.5, baselineY);
      ctx.stroke();
      ctx.restore();
    }

    // Time axis labels (start, mid, end)
    const firstBucket = buckets[0];
    const lastBucket = buckets[count - 1];
    if (firstBucket !== undefined && lastBucket !== undefined) {
      const spanMs = Math.max(0, lastBucket.endMs - firstBucket.startMs);
      ctx.save();
      ctx.fillStyle = palette.axisText;
      ctx.font = '10px var(--vscode-editor-font-family, monospace)';
      ctx.textBaseline = 'top';

      const labelY = baselineY + 4;
      ctx.textAlign = 'left';
      ctx.fillText(formatHistogramLabel(firstBucket.startMs, spanMs), PAD_X, labelY);

      if (canvasWidth >= 320 && spanMs > 0) {
        const midMs = firstBucket.startMs + spanMs / 2;
        ctx.textAlign = 'center';
        ctx.fillText(formatHistogramLabel(midMs, spanMs), canvasWidth / 2, labelY);
      }

      if (spanMs > 0) {
        ctx.textAlign = 'right';
        ctx.fillText(formatHistogramLabel(lastBucket.endMs, spanMs), PAD_X + plotWidth, labelY);
      }
      ctx.restore();
    }
  }

  function localPointerX(event: PointerEvent): number {
    const canvas = canvasEl;
    if (canvas === null) {
      return 0;
    }
    const rect = canvas.getBoundingClientRect();
    return event.clientX - rect.left;
  }

  function handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || buckets.length === 0) {
      return;
    }
    const x = localPointerX(event);
    isDragging = true;
    dragStartX = x;
    dragCurrentX = x;
    hoveredIndex = null;
    canvasEl?.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent): void {
    const x = localPointerX(event);
    if (isDragging) {
      dragCurrentX = x;
      return;
    }
    hoverClientX = x;
    hoveredIndex = bucketIndexAtX(x);
  }

  function handlePointerUp(event: PointerEvent): void {
    if (!isDragging) {
      return;
    }
    const x = localPointerX(event);
    isDragging = false;
    dragCurrentX = x;

    if (canvasEl?.hasPointerCapture(event.pointerId)) {
      canvasEl.releasePointerCapture(event.pointerId);
    }

    if (buckets.length === 0) {
      return;
    }

    const dragDistance = Math.abs(dragCurrentX - dragStartX);
    if (dragDistance >= 4) {
      const startIdx = bucketIndexAtX(Math.max(PAD_X, Math.min(dragStartX, dragCurrentX)));
      const endIdx = bucketIndexAtX(
        Math.min(canvasWidth - PAD_X, Math.max(dragStartX, dragCurrentX)),
      );
      if (startIdx !== null && endIdx !== null) {
        const leftBucket = buckets[Math.min(startIdx, endIdx)];
        const rightBucket = buckets[Math.max(startIdx, endIdx)];
        if (leftBucket !== undefined && rightBucket !== undefined) {
          store.setTimeRange({
            startMs: Math.floor(leftBucket.startMs),
            endMs: Math.ceil(rightBucket.endMs),
          });
        }
      }
    }
  }

  function handlePointerLeave(): void {
    if (!isDragging) {
      hoveredIndex = null;
    }
  }

  function handleDoubleClick(): void {
    if (store.timeRange !== null) {
      store.setTimeRange(null);
    }
  }

  onMount(() => {
    const mutationObserver = new MutationObserver(() => {
      themeTick += 1;
    });
    mutationObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    mutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });

    return () => {
      mutationObserver.disconnect();
    };
  });

  $effect(() => {
    const el = containerEl;
    if (el === null) {
      return;
    }
    canvasWidth = el.clientWidth;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        canvasWidth = Math.floor(entry.contentRect.width);
      }
    });
    resizeObserver.observe(el);
    return () => {
      resizeObserver.disconnect();
    };
  });

  $effect(() => {
    // Re-draw whenever data, size, theme, hover, or brush selection changes.
    void buckets;
    void canvasWidth;
    void themeTick;
    void hoveredIndex;
    void isDragging;
    void dragStartX;
    void dragCurrentX;
    void collapsed;
    if (!collapsed) {
      drawHistogram();
    }
  });
</script>

{#if store.phase === 'ready'}
  {#if !store.hasTimestamps}
    <div
      class="flex shrink-0 items-center justify-between border-b border-border bg-surface/60 px-3 py-1 text-[11px] text-muted select-none"
    >
      <span>Timeline unavailable — no timestamps detected in this file.</span>
    </div>
  {:else}
    <section
      aria-label="Log volume histogram"
      class="relative shrink-0 border-b border-border bg-surface/70 select-none"
    >
      <div class="flex h-6 items-center justify-between px-3 text-[11px]">
        <button
          type="button"
          onclick={() => (collapsed = !collapsed)}
          aria-expanded={!collapsed}
          class="inline-flex cursor-pointer items-center gap-1.5 font-medium text-editor-fg hover:text-link focus-visible:outline-1 focus-visible:outline-focus"
        >
          <span class="inline-block w-3 text-center font-mono text-[10px] text-muted">
            {collapsed ? '▸' : '▾'}
          </span>
          <span>Timeline</span>
          {#if timeSpanLabel}
            <span class="ml-1 font-mono text-[10px] font-normal tabular-nums text-muted">
              {timeSpanLabel}
            </span>
          {/if}
        </button>

        <div class="flex items-center gap-2">
          {#if !collapsed && buckets.length > 1}
            <span class="hidden text-[10px] text-muted sm:inline">
              Drag to zoom{store.timeRange !== null ? ' · Double-click to reset' : ''}
            </span>
          {/if}
          {#if store.timeRange !== null}
            <button
              type="button"
              onclick={() => store.setTimeRange(null)}
              class="cursor-pointer rounded-xs border border-border bg-editor-bg px-1.5 py-0.5 text-[10px] font-medium text-editor-fg hover:bg-row-hover focus-visible:outline-1 focus-visible:outline-focus"
            >
              Reset zoom
            </button>
          {/if}
        </div>
      </div>

      {#if !collapsed}
        <div bind:this={containerEl} class="relative w-full" style:height={`${CANVAS_HEIGHT}px`}>
          <canvas
            bind:this={canvasEl}
            onpointerdown={handlePointerDown}
            onpointermove={handlePointerMove}
            onpointerup={handlePointerUp}
            onpointerleave={handlePointerLeave}
            ondblclick={handleDoubleClick}
            class="block h-full w-full cursor-crosshair"
            aria-label="Interactive log volume histogram. Drag across bars to filter by time range, double-click to reset zoom."
          ></canvas>

          {#if hoveredBucket !== null && !isDragging}
            <div
              role="tooltip"
              style:left={`${tooltipLeftPx}px`}
              class="pointer-events-none absolute top-1 z-20 w-[220px] rounded-xs border border-border bg-surface-elevated px-2.5 py-1.5 text-[11px] text-editor-fg shadow-sm"
            >
              <div
                class="border-b border-border/70 pb-1 font-mono text-[10px] tabular-nums text-muted"
              >
                <div>{formatFullTimestamp(hoveredBucket.startMs)}</div>
                {#if hoveredBucket.endMs !== hoveredBucket.startMs}
                  <div>→ {formatFullTimestamp(hoveredBucket.endMs)}</div>
                {/if}
              </div>
              <div
                class="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums"
              >
                <span class="text-muted">Total</span>
                <span class="font-semibold text-editor-fg">
                  {hoveredBucket.total.toLocaleString('en-US')}
                </span>
              </div>
              <div
                class="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums"
              >
                {#each DISPLAY_LEVELS as level (level)}
                  {#if hoveredBucket.counts[level] > 0}
                    <div class="flex items-center justify-between gap-1">
                      <span class="inline-flex items-center gap-1 text-muted">
                        <span
                          class={`h-1.5 w-1.5 rounded-full ${levelDotClass(level)}`}
                          aria-hidden="true"
                        ></span>
                        {levelFullLabel(level)}
                      </span>
                      <span class="text-editor-fg">
                        {hoveredBucket.counts[level].toLocaleString('en-US')}
                      </span>
                    </div>
                  {/if}
                {/each}
              </div>
            </div>
          {/if}
        </div>
      {/if}
    </section>
  {/if}
{/if}
