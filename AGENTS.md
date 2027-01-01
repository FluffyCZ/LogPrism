# LogPrism — Agent & Engineering Architecture Guide

LogPrism is a high-performance visual Log & JSONL explorer extension for VS Code (`CustomReadonlyEditorProvider`).
All contributors and AI agents MUST adhere strictly to the architectural boundaries and quality gates documented here.

---

## 1. Strict 4-Layer Architecture

The codebase under `src/` is partitioned into four isolated layers with unidirectional dependencies:

```text
src/
├── shared/      # Pure domain types & typed message contracts (zero runtime env deps)
├── engine/      # Pure Node.js log engine & worker_threads entry (NO vscode, NO DOM)
├── extension/   # VS Code Extension Host integration (provider, commands, worker bridge)
└── webview/     # Svelte 5 (runes) + Tailwind CSS v4 UI (NO vscode, NO Node built-ins)
```

### Layer Dependency Matrix

| Layer            | Allowed Imports                                                         | Forbidden Imports                                                        |
| ---------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `src/shared/`    | Other files in `src/shared/`                                            | `vscode`, Node built-ins (`node:*`), DOM APIs, Svelte                    |
| `src/engine/`    | `src/shared/`, Node.js built-ins (`node:*`), pure Node packages         | **`vscode`**, DOM/browser APIs, `src/extension/`, `src/webview/`         |
| `src/extension/` | `vscode`, `src/shared/`, Node.js built-ins (`node:*`), `src/extension/` | `src/webview/`, direct DOM APIs                                          |
| `src/webview/`   | `src/shared/`, Svelte 5, browser/DOM APIs, `src/webview/`               | **`vscode`**, Node built-ins (`node:*`), `src/engine/`, `src/extension/` |

---

## 2. Hard Architectural Rules

1. **Pure Node.js Engine (`src/engine/`):**
   - `src/engine/` MUST NEVER import `vscode` or rely on any DOM/browser APIs.
   - All engine modules must run unmodified inside Node.js `worker_threads` and Vitest (`environment: 'node'`).
   - Enforced at both type-check time (`tsconfig.extension.json`, `lib: ["ES2022"]`, `types: ["node"]`) and lint time (`no-restricted-imports`).

2. **Strictly Typed Cross-Boundary Protocol (`src/shared/protocol.ts`):**
   - All communication between Extension Host, Worker, and Webview MUST use strictly typed discriminated unions defined in `src/shared/protocol.ts`:
     - `WebviewToHostMessage` & `HostToWebviewMessage`
     - `HostToWorkerMessage` & `WorkerToHostMessage`
   - Incoming `unknown` payloads across `postMessage` / `onDidReceiveMessage` boundaries MUST be validated with runtime type guards — never cast silently with `as`.

3. **Strict TypeScript & Language Policy:**
   - `strict: true` is mandatory across all `tsconfig.*.json` files (`noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`).
   - **No `any`** and **no silent `as` type assertions** (const assertions `as const` are permitted). Use narrowing, type guards, or generics instead.
   - All code, identifiers, file names, commit messages, and comments MUST be written in **English only**.

4. **VS Code Native Theming (`src/webview/`):**
   - All Webview colors, backgrounds, borders, typography, and interactive states MUST use VS Code CSS variables (`--vscode-*`) mapped to Tailwind CSS v4 `@theme` tokens in `src/webview/styles/app.css`.
   - Never hardcode hex/rgb palette values for UI surfaces or text; every VS Code light, dark, and high-contrast theme must work natively.

5. **Svelte 5 Runes Mode:**
   - Always use Svelte 5 runes (`$state`, `$state.raw`, `$derived`, `$props`, `$effect`) and modern syntax (`onclick={...}`, `{#snippet}`, `{@render}`, `<svelte:window>`).
   - Never use legacy Svelte 3/4 syntax (`export let`, `$:`, `on:click`, `<slot>`, writable stores for local UI state).
   - Prefer `$state.raw` for large immutable arrays/objects (such as log rows or preview slices) to avoid unnecessary deep proxy overhead.
   - Always use keyed `{#each}` blocks with stable unique keys (never array indices).

6. **Parser Tests & Anonymized Fixtures (`src/engine/parsers/`):**
   - Any addition or modification to a parser in `src/engine/parsers/` MUST include Vitest unit tests using anonymized fixture files stored under `tests/fixtures/`.
   - Never commit real secrets, PII, internal hostnames, or production tokens in fixture files.

7. **Webview Security & Resource Lifecycle:**
   - Every Webview HTML document MUST enforce a strict nonce-based Content Security Policy (`default-src 'none'`, `script-src 'nonce-...'`, no `'unsafe-inline'` scripts or `eval`).
   - Every custom editor tab MUST dispose its `worker_threads` Worker, event listeners, and subscriptions cleanly inside `webviewPanel.onDidDispose`.

---

## 3. Dual Build & Verification Workflow

This repository uses `pnpm` with a dual bundler pipeline:

- **Extension Host & Engine Worker (`esbuild.config.mjs`):**
  - `src/extension/extension.ts` → `dist/extension.js`
  - `src/engine/worker.ts` → `dist/worker.js`
- **Webview UI (`vite.config.ts`):**
  - `src/webview/main.ts` → `dist/webview/webview.js` + `dist/webview/webview.css`

### Required Verification Commands

Before completing any task, all four quality gates must pass with zero errors:

```bash
pnpm typecheck   # tsc (extension + webview) + svelte-check
pnpm lint        # ESLint (TypeScript + Svelte + layer boundary rules)
pnpm test        # Vitest unit tests (pure Node engine & protocol)
pnpm build       # Production-ready esbuild + Vite bundles
```
