# 0002. `c2pa.created` alone is not AI evidence

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
Rule 2 flagged any `c2pa.created` action without `c2pa.captured` as HIGH AI. The C2PA spec has no `c2pa.captured`
action: cameras record `c2pa.created` with a digital source type. Real Pixel 10 / Pixel 10 Pro XL photos
(`c2pa.created` + `computationalCapture`) were all flagged HIGH AI by the old code.

## Decision
- `c2pa.created` is not evidence on its own; the IPTC digital source type decides.
- A capture claim (`digitalCapture` or `computationalCapture`) counts only when it is in a C2PA action assertion
  (ExifTool tag `Actions Digital Source Type`). Plain XMP/IPTC `Digital Source Type` is ignored for `REAL` because
  anyone can write it unsigned.
- AI evidence always wins over a capture claim (e.g. a camera photo later AI-edited → `AI`).

## Consequences
- Pixel 10 photos now give `REAL` (after the signature check in 0004).
- Older camera manifests without a source type (Leica M11-P firmware 2.0.0b) give `UNKNOWN`.
- Google Photos adds an `algorithmicallyEnhanced` entry to Pixel photos; this is treated as non-AI enhancement.

## Alternatives considered
- Trust any `digitalCapture` tag: rejected — trivially forged via XMP.
