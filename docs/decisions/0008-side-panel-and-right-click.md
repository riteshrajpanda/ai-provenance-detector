# 0008. Side panel, right-click "Check provenance", and `<all_urls>`

- **Date:** 2026-12-03
- **Status:** Accepted; the `blob:` limitation is superseded by 0011

## Context
The popup was limited to 600px height, closed when focus left it, and checking a web image meant saving it and picking
it again. Every check needed two clicks.

## Decision
- The toolbar icon opens a **side panel** (`side_panel.default_path: popup.html`); the popup is removed. A service
  worker (`background.js`) sets `openPanelOnActionClick`.
- An image **context menu** "Check provenance" opens the panel and passes `{ srcUrl, pageUrl }` through
  `chrome.storage.session`; the panel downloads the image (http/https/data only) and analyzes it. The handler is exposed
  as `self.handleCheckProvenance` so it can be tested without a real right-click.
- The panel needs `host_permissions: ["<all_urls>"]` to download images from any site (chosen by the user over an
  optional permission requested on first use).
- Analysis starts automatically on pick, drop or right-click; the button became "Analyze again" (retry, e.g. after
  starting the server). Drops accept files and image URLs.

## Consequences
- Install shows the "Read and change all your data on all websites" warning.
- `blob:` page images can't be fetched from the panel; the user is told to save and pick the file.
- Website images usually have stripped metadata, so right-click results are often `UNKNOWN`.
- Requires Chrome/Edge 116+ (`sidePanel.open`). Verified with Playwright in Chromium and Edge.

## Alternatives considered
- Optional permission on first right-click: no install warning, but an extra prompt and more code.
- Keep the popup alongside the panel: two entry points to maintain.
