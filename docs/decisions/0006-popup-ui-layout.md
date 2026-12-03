# 0006. Popup UI layout and verdict styling

- **Date:** 2026-12-03
- **Status:** Partly superseded by 0008 (side panel replaces the popup; 400px width / 80px preview / 600px limits no
  longer apply). Styling decisions still hold.

## Context
Playwright screenshots of the popup showed: outdated subtitle, the browser's grey file button, disabled buttons that
looked enabled, a huge raw metadata dump, duplicated evidence, no preview, and an amber "warning" style for `UNKNOWN`.

## Decision
- Native file input hidden; the dashed label is the picker and shows the file name and an 80px-high preview.
- Button gradients apply only `:not(:disabled)` — the ID selectors were overriding `button:disabled`.
- Buttons side by side, equal width; popup `min-width: 400px` so labels fit on one line.
- Raw metadata in a collapsed `<details>`, hidden until a result exists.
- Reasons: no separate "stripped" note (already a reason), identical reasons deduplicated, software-agent reasons name
  the tag they came from; heading "Why:".
- Colours: `AI` red, `REAL` green, `UNKNOWN` neutral slate/indigo (`.status-unknown`).

## Consequences
- Results with three reasons are ~650px tall, so Chrome's 600px popup scrolls slightly.
- Expanded raw metadata wraps awkwardly because ExifTool pads tag names (not addressed).

## Alternatives considered
- Larger preview (160px): pushed results to ~800px.
