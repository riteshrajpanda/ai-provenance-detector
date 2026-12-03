# 0011. Read right-clicked `blob:` images inside the page

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
0008 rejected `blob:` image URLs. ChatGPT shows its generated images as `blob:` URLs, so right-click → Check provenance
failed there ("can't download blob: images"). A blob URL only resolves inside the document that created it, so the side
panel can't fetch it.

## Decision
- `background.js` passes the clicked image's `tabId` and `frameId` along with `srcUrl`.
- For `blob:` URLs the panel runs a small function in that tab/frame with `chrome.scripting.executeScript`, which
  fetches the blob and returns it as a `data:` URL; the panel then analyzes it like any other file. Named
  `<site>-image.<ext>` (blob URLs have no file name).
- Adds the `scripting` permission (host access already covered by `<all_urls>`).
- `blob:` URLs from a drag-and-drop still can't be read (no tab is known) — the error says to right-click instead.

## Consequences
- Verified with Playwright on a page that serves the real ChatGPT PNG through a blob URL: verdict `AI`, signed by OpenAI,
  one history step — the C2PA data survived.
- Whether a site's blob holds the **original** file is up to the site: if it re-encodes the image for display, its
  metadata is gone and the result is `UNKNOWN`. Downloading the original and dropping it in is the fallback.

## Alternatives considered
- Content script on every page: always-on injection for a rare need; `executeScript` on demand is enough.
