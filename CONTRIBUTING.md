# Contributing to LogPrism

Thank you for your interest in contributing to **LogPrism**!

## Local Setup

### Prerequisites

- **Node.js** 22+
- **pnpm** 9+ / 10+
- **VS Code** 1.95+

### Commands

```bash
pnpm install        # Install dependencies
pnpm watch          # Watch-build extension, worker, and webview in parallel
pnpm build          # Build production-ready bundles
pnpm test           # Run Vitest unit tests
pnpm typecheck      # Run tsc (extension + webview) and svelte-check
pnpm lint           # Run ESLint (TypeScript, Svelte, and layer rules)
pnpm format:check   # Verify Prettier formatting
```

To debug inside VS Code, press **`F5`** to open an Extension Development Host and open any `.log`, `.jsonl`, or `.ndjson` file via **LogPrism: Open with LogPrism**.

---

## Architecture Boundaries

LogPrism enforces a strict 4-layer architecture under `src/` (validated by both TypeScript project references and ESLint `no-restricted-imports` rules):

```text
src/
├── shared/      # Pure domain types & typed message contracts (zero runtime env deps)
├── engine/      # Pure Node.js log engine & worker_threads entry (NO vscode, NO DOM)
├── extension/   # VS Code Extension Host integration (provider, commands, worker bridge)
└── webview/     # Svelte 5 (runes) + Tailwind CSS v4 UI (NO vscode, NO Node built-ins)
```

Key rules:

- **`src/engine/` must stay pure Node.js** — never import `vscode` or browser/DOM APIs. All engine logic must run unmodified inside `worker_threads` and Vitest (`environment: 'node'`).
- **Typed cross-boundary messages** — all Host ↔ Worker and Host ↔ Webview messages live in `src/shared/protocol.ts` and must be validated with runtime type guards (no `any` or silent `as` casts).
- **Native VS Code theming** — all Webview colors and surfaces must use `--vscode-*` CSS tokens mapped in `src/webview/styles/app.css`.
- **Svelte 5 runes mode** — use `$state`, `$state.raw`, `$derived`, `$props`, `$effect`, and modern event attributes (`onclick={...}`).

---

## Adding Support for a New Log Format

1. **Create an anonymized fixture file** in `tests/fixtures/` containing 10–30 realistic lines covering timestamps, severity levels, structured fields, and any multiline stack traces.
   - **Never commit real secrets, tokens, emails, IP addresses, or internal hostnames.**
2. **Implement or extend the parser** in `src/engine/parsers/` (keeping it pure, allocation-conscious, and deterministic).
3. **Wire it into `src/engine/parsers/index.ts`** so hybrid log files continue to detect JSONL, logfmt, and plaintext gracefully.
4. **Add Vitest unit tests** in `tests/parsers.test.ts` (and `tests/indexer.test.ts` if multiline grouping or byte offsets are affected) verifying timestamp parsing, severity classification, message/logger extraction, structured fields, and source links.
5. **Run all quality gates** before opening a pull request:

```bash
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
```
