# 0009. Plain-language result card and history from c2patool

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
Results were technical reason strings. c2patool's JSON already has, per manifest, the signer (`signature_info.issuer`
/ `common_name`), signing time, actions with IPTC source types and software agents, and parent ingredients — enough
for a human summary and an edit history.

## Decision
- c2patool runs **once** per image that has embedded C2PA or an allowlisted remote manifest (not only for `REAL`).
  The same result drives the `REAL` trust rule (0004, unchanged) and the new `provenance` response field:
  `{ summary, facts: { tool, camera, signedBy, date }, history, validationState }`.
- `buildHistory` walks `active_manifest` → ingredients (prefer `parentOf`, else the first with a manifest — older Adobe
  manifests use `componentOf`), oldest step first, with readable action and source-type labels.
- `describeResult` writes one sentence per case (AI with/without trusted credentials, REAL, stripped, untrusted signer,
  trusted but no claim, could not verify, no proof).
- **c2patool would fetch remote manifests itself**, bypassing the host allowlist (0003). We download allowlisted
  manifests ourselves and pass them with `--external-manifest`; for non-allowlisted URLs c2patool is not run.
- If trust lists are unavailable, c2patool still runs without the trust check so history is shown; `REAL` is downgraded.
- Uploads keep a sanitized original extension (`<uuid>.png`): c2patool identifies PNG only by extension, so PNG
  credentials (Firefly, and any PNG camera capture) were previously unreadable — a latent bug in the 0004 check.
- c2patool's timeout is our own timer, because spawn's `timeout` option keeps the process alive if the binary is missing.

## Consequences
- One extra c2patool run (~0.3–1 s) for AI images with C2PA.
- Old fields (`ai.*`) unchanged; clients that ignore `provenance` keep working.

## Alternatives considered
- Build the card from ExifTool's flattened tags: loses which manifest each tag belongs to, so no reliable history.
