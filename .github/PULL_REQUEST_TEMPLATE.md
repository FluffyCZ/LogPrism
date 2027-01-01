## Summary

<!-- Briefly explain what this pull request changes and why. -->

## Changes

-

## Architecture & Quality Checklist

- [ ] Architecture boundaries preserved (`src/engine/` has zero `vscode` or DOM imports; `src/webview/` has zero `vscode` or Node built-in imports)
- [ ] Cross-boundary messages in `src/shared/protocol.ts` are strictly typed and validated by runtime type guards
- [ ] Any parser additions or updates include Vitest unit tests with **anonymized** fixtures in `tests/fixtures/` (no secrets, PII, or internal hostnames)
- [ ] UI styling uses VS Code `--vscode-*` theme tokens (tested in Light & Dark themes if UI changed)
- [ ] All quality gates pass locally:
  - [ ] `pnpm typecheck`
  - [ ] `pnpm lint`
  - [ ] `pnpm format:check`
  - [ ] `pnpm test`
  - [ ] `pnpm build`
