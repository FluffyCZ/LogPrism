<script lang="ts">
  import JsonTree from './JsonTree.svelte';

  interface Props {
    data: unknown;
    keyPath?: string;
    depth?: number;
    onAddFilter: (key: string, value: string) => void;
  }

  let { data, keyPath = '', depth = 0, onAddFilter }: Props = $props();

  let expandedKeys = $state<Record<string, boolean>>({});

  function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function isExpandable(value: unknown): boolean {
    if (Array.isArray(value)) {
      return value.length > 0;
    }
    if (isPlainRecord(value)) {
      return Object.keys(value).length > 0;
    }
    return false;
  }

  function isExpanded(key: string): boolean {
    const explicit = expandedKeys[key];
    if (explicit !== undefined) {
      return explicit;
    }
    return depth < 2;
  }

  function toggleExpanded(key: string): void {
    expandedKeys = {
      ...expandedKeys,
      [key]: !isExpanded(key),
    };
  }

  function childPath(key: string): string {
    return keyPath.length > 0 ? `${keyPath}.${key}` : key;
  }

  function formatContainerSummary(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.length}]`;
    }
    if (isPlainRecord(value)) {
      return `{${Object.keys(value).length}}`;
    }
    return '';
  }

  function isFilterablePrimitive(value: unknown): value is string | number | boolean {
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
  }

  interface TreeItem {
    readonly key: string;
    readonly value: unknown;
    readonly isObjectKey: boolean;
    readonly path: string;
    readonly expandable: boolean;
    readonly expanded: boolean;
  }

  const treeItems = $derived.by((): readonly TreeItem[] => {
    const rawEntries: readonly (readonly [string, unknown, boolean])[] = isPlainRecord(data)
      ? Object.entries(data).map(([k, v]) => [k, v, true])
      : Array.isArray(data)
        ? data.map((v, idx) => [String(idx), v, false])
        : [];

    return rawEntries.map(([key, value, isObjectKey]) => ({
      key,
      value,
      isObjectKey,
      path: childPath(key),
      expandable: isExpandable(value),
      expanded: isExpanded(key),
    }));
  });
</script>

<ul class="m-0 list-none p-0 font-mono text-[11px] leading-[18px]">
  {#each treeItems as item (item.key)}
    <li class="min-w-0">
      {#if item.expandable}
        <div class="group flex items-start gap-1 rounded-xs px-1 py-0.5 hover:bg-row-hover">
          <button
            type="button"
            onclick={() => toggleExpanded(item.key)}
            aria-expanded={item.expanded}
            class="flex min-w-0 flex-1 cursor-pointer items-baseline gap-1 text-left focus-visible:outline-1 focus-visible:outline-focus"
          >
            <span class="w-3 shrink-0 text-center text-[10px] text-muted">
              {item.expanded ? '▾' : '▸'}
            </span>
            <span class={item.isObjectKey ? 'shrink-0 text-syntax-key' : 'shrink-0 text-muted'}>
              {item.isObjectKey ? item.key : `[${item.key}]`}
            </span>
            <span class="text-muted">:</span>
            <span class="text-muted">{formatContainerSummary(item.value)}</span>
          </button>
        </div>

        {#if item.expanded}
          <div class="ml-3 border-l border-border/60 pl-2">
            <JsonTree
              data={item.value}
              keyPath={item.isObjectKey ? item.path : keyPath}
              depth={depth + 1}
              {onAddFilter}
            />
          </div>
        {/if}
      {:else}
        <div class="group flex items-start gap-1 rounded-xs px-1 py-0.5 hover:bg-row-hover">
          <span class="w-3 shrink-0" aria-hidden="true"></span>
          <span class={item.isObjectKey ? 'shrink-0 text-syntax-key' : 'shrink-0 text-muted'}>
            {item.isObjectKey ? item.key : `[${item.key}]`}
          </span>
          <span class="shrink-0 text-muted">:</span>

          <span class="min-w-0 flex-1 break-all">
            {#if typeof item.value === 'string'}
              <span class="text-syntax-string">"{item.value}"</span>
            {:else if typeof item.value === 'number'}
              <span class="text-syntax-number tabular-nums">{item.value}</span>
            {:else if typeof item.value === 'boolean'}
              <span class="text-syntax-boolean">{item.value ? 'true' : 'false'}</span>
            {:else if item.value === null}
              <span class="text-syntax-null">null</span>
            {:else if Array.isArray(item.value)}
              <span class="text-muted">[]</span>
            {:else if isPlainRecord(item.value)}
              <span class="text-muted">{'{}'}</span>
            {:else}
              <span class="text-syntax-null">undefined</span>
            {/if}
          </span>

          {#if item.isObjectKey && isFilterablePrimitive(item.value)}
            <button
              type="button"
              onclick={() => onAddFilter(item.path, String(item.value))}
              title={`Filter by ${item.path}:${String(item.value)}`}
              aria-label={`Add filter ${item.path}:${String(item.value)}`}
              class="ml-1 shrink-0 cursor-pointer rounded-xs border border-border bg-editor-bg px-1 text-[10px] leading-4 font-semibold text-editor-fg opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 hover:border-focus hover:bg-surface-elevated focus-visible:outline-1 focus-visible:outline-focus"
            >
              +
            </button>
          {/if}
        </div>
      {/if}
    </li>
  {/each}
</ul>
