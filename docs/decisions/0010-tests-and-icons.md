# 0010. Test setup and generated icons

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
CLAUDE.md requires real tests for every change, but the project had none. The extension had no icon.

## Decision
- **Tests:** Node's built-in runner (`npm test` → `node --test "tests/**/*.test.js"`; Node 24 needs a glob, not a
  folder). No new dependencies.
  - Fixtures in `tests/fixtures/` are trimmed from real samples (ChatGPT, Firefly, Pixel 10, Leica, stripped, Canon,
    self-signed): only tags/fields the code uses; no GPS, thumbnails or certificate data; Leica serial masked.
  - No network: `fetch` is stubbed. c2patool is replaced by Node itself (`C2PATOOL_CMD=process.execPath`) running a
    small script passed as the "image" that prints a fixture or an error. Each pipeline test file sets env and a temp
    dir before requiring `ai-detect.js`, because config is read at module load.
- **Icons:** `icons/icon.svg` (shield + check, header gradient) is the source; `icon-16/32/48/128.png` are rendered
  from it with Playwright's Chromium (one-off script, not committed). Re-render after editing the SVG.

## Consequences
- 37 tests, ~1 s. Browser UI is verified with Playwright (not part of `npm test`).

## Alternatives considered
- Jest/Vitest: extra dependencies for no benefit here.
- Injecting a c2patool runner into `ai-detect.js` for tests: changes the public API just for tests.
