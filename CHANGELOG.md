# Changelog

All notable changes to **LogPrism** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2027-01-01

### Added

- **Streaming Byte-Offset Log Engine (`worker_threads`)**
  - Chunked byte-offset indexer with compact columnar typed arrays for low-memory indexing of large `.log`, `.jsonl`, and `.ndjson` files.
  - Hybrid per-line parsers supporting JSONL/NDJSON, logfmt, and plaintext logs, including mixed-format files.
  - Multiline stack-trace folding (Node.js, Java, Python, Go, .NET) and source code link extraction (`file:line:column`).
  - Live file tailing via `fs.watch` + configurable polling fallback, handling incremental appends and file truncation/rotation.
- **Visual Log Explorer Webview (Svelte 5 + Tailwind CSS v4)**
  - Interactive Canvas 2D stacked severity histogram with hover breakdown tooltips and drag-to-zoom time filtering.
  - Virtualized fixed-height log table with on-demand paged row hydration, `Δt` elapsed-time badges, slow-gap highlighting, and live-tail follow/pause controls.
  - Resizable entry inspector with collapsible JSON tree, one-click field filtering, clickable workspace source links, and copy raw/JSON actions.
  - Full keyboard navigation (`/`, `↑`/`↓`, `j`/`k`, `PageUp`/`PageDown`, `Esc`) and 100% native VS Code theme support via `--vscode-*` CSS tokens.
- **VS Code Integration & Configuration**
  - Readonly custom editor (`logprism.logEditor`) with `Open with LogPrism` and compact codicon `Open Raw Text` (`$(go-to-file)`) actions.
  - Live-updating settings: `logprism.histogramBucketCount`, `logprism.slowDeltaThresholdMs`, and `logprism.tailPollIntervalMs`.
