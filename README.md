<div align="center">
  <img src="assets/icon.png" alt="LogPrism logo" width="96" height="96" />

  <h1>LogPrism</h1>

  <p><strong>High-performance visual log &amp; JSONL explorer for VS Code.</strong></p>

  <p>
    <a href="https://github.com/FluffyCZ/LogPrism/actions/workflows/ci.yml">
      <img src="https://github.com/FluffyCZ/LogPrism/actions/workflows/ci.yml/badge.svg" alt="CI status" />
    </a>
    <a href="https://marketplace.visualstudio.com/items?itemName=FluffyCZ.logprism">
      <img src="https://img.shields.io/visual-studio-marketplace/v/FluffyCZ.logprism?label=VS%20Code%20Marketplace&color=007ACC" alt="VS Code Marketplace" />
    </a>
    <a href="https://open-vsx.org/extension/FluffyCZ/logprism">
      <img src="https://img.shields.io/open-vsx/v/FluffyCZ/logprism?label=Open%20VSX&color=A855F7" alt="Open VSX" />
    </a>
    <a href="https://github.com/FluffyCZ/LogPrism/blob/main/LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-22C55E.svg" alt="MIT License" />
    </a>
  </p>
</div>

---

## Preview

<p align="center">
  <img src="assets/demo.gif" alt="LogPrism interactive log explorer demo" width="100%" />
</p>

---

## Features

- **Streaming Byte-Offset Engine for Massive Files** — Indexes multi-hundred-megabyte log files off the main thread inside a dedicated Node.js `worker_threads` worker using compact typed arrays (`Float64Array`, `Uint32Array`, `Uint8Array`), hydrating only the visible virtualized rows from disk on demand.
- **Hybrid Parsing & Multiline Folding** — Automatically detects **JSONL / NDJSON**, **logfmt**, and **plaintext** entries within the same file, folding multiline stack traces (Java, Node.js, Python, Go, C#/.NET) onto their parent entry with `+N lines` badges.
- **Interactive Canvas Histogram** — Stacked severity timeline (`FATAL`, `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`, `UNKNOWN`) with hover tooltips and click-and-drag time-range brush zooming (double-click to reset).
- **Instant Filtering & Structured Inspection** — Filter by severity pills (click to toggle, `Shift+Click` or double-click to solo), case-sensitive or regex search, and one-click structured field filters from the collapsible JSON tree inspector.
- **Live Tailing (`Follow` Mode)** — Watches active files with `fs.watch` plus a configurable polling fallback, streaming appended entries and handling log truncation/rotation cleanly while pausing auto-scroll automatically when you scroll up.
- **Clickable Source Links & Elapsed Gaps (`Δt`)** — Jump directly from stack traces and log lines (`path/to/file.ts:42:8`) to the exact line and column in your workspace, and spot latency spikes with configurable `Δt` slow-gap highlighting.
- **100% Native VS Code Theming** — Built strictly with `--vscode-*` CSS theme tokens so every Dark, Light, and High-Contrast VS Code theme feels native out of the box.

---

## Supported Formats

| Format                      | Detection & Extracted Data                                                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **JSONL / NDJSON**          | Parses per-line JSON objects; extracts timestamp (`timestamp`, `time`, `ts`, `@timestamp`, `date`), severity (`level`, `severity`, `lvl`, Pino numeric levels), logger/service, message, and full interactive JSON tree. |
| **logfmt**                  | Parses `key=value` and quoted pairs (`ts=... level=error service=auth msg="..."`); surfaces every key-value pair as filterable structured fields.                                                                        |
| **Plaintext**               | Recognizes ISO-8601, RFC 3339, space-separated timestamps, bracketed/prefixed levels, logger tags, and inline stack traces.                                                                                              |
| **Multiline & Mixed Files** | Folds indented continuation lines, `at ...` frames, `Caused by:`, Python `Traceback` / `File "..."` frames, and mixed JSONL + plaintext lines seamlessly.                                                                |

---

## Keyboard Shortcuts

| Key / Interaction                        | Action                                              |
| ---------------------------------------- | --------------------------------------------------- |
| `/`                                      | Focus the search input                              |
| `↑` / `↓` or `k` / `j`                   | Select previous / next log entry                    |
| `PageUp` / `PageDown`                    | Jump 15 rows up / down while inspecting             |
| `Enter` / `Space`                        | Inspect focused row                                 |
| `Esc`                                    | Clear search (when focused) or close inspector pane |
| `Shift+Click` or Double-click level pill | Solo / un-solo a single severity level              |
| Drag on histogram                        | Zoom to selected time window                        |
| Double-click histogram                   | Reset time-range zoom                               |

---

## Usage & Settings

Right-click any `.log`, `.jsonl`, or `.ndjson` file in the Explorer and select **LogPrism: Open with LogPrism**, or use the editor title bar icon to switch between LogPrism and raw text at any time.

### Optional: Set LogPrism as Your Default Editor

LogPrism registers with `priority: "option"` so it never hijacks your existing workflow. To open `.log`, `.jsonl`, or `.ndjson` files in LogPrism by default, add the following to your VS Code `settings.json`:

```json
{
  "workbench.editorAssociations": {
    "*.log": "logprism.logEditor",
    "*.jsonl": "logprism.logEditor",
    "*.ndjson": "logprism.logEditor"
  }
}
```

### Extension Settings

| Setting                         | Default | Description                                                                                          |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| `logprism.histogramBucketCount` | `80`    | Number of time buckets rendered in the interactive histogram (`20`–`200`).                           |
| `logprism.slowDeltaThresholdMs` | `1000`  | Minimum `Δt` gap in milliseconds between consecutive matched entries to highlight as slow (`>= 50`). |
| `logprism.tailPollIntervalMs`   | `750`   | Fallback polling interval in milliseconds when `Follow` (live tail) mode is active (`200`–`10000`).  |

---

## Development

```bash
pnpm install        # Install dependencies
pnpm build          # Build extension, worker, and webview bundles
pnpm test           # Run Vitest unit tests (pure Node.js engine & protocol)
pnpm typecheck      # Type-check extension, webview, and Svelte components
pnpm lint           # Run ESLint (including strict layer-boundary checks)
```

Press **`F5`** in VS Code to launch an Extension Development Host with LogPrism loaded. See [CONTRIBUTING.md](CONTRIBUTING.md) for architecture boundaries and how to add new log parsers.

---

## License

[MIT](LICENSE)
