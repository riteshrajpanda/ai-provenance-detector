# 0004. `REAL` requires a trusted C2PA signature

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
ExifTool reads C2PA claims but does not verify signatures. Using c2patool's free test certificate, an AI image
(four-winged frog) was signed as `c2pa.created` + `digitalCapture` and got `REAL`.

## Decision
When the metadata verdict is `REAL`, run `c2patool <image> trust --trust_anchors <file>` and keep `REAL` only if
`validation_state === 'Trusted'`; otherwise downgrade to `UNKNOWN` with a reason.
- Binary: `c2patool.exe` v0.27.23 next to `exiftool.exe` (git-ignored), override with `C2PATOOL_CMD`.
- Trust anchors (`C2PA_TRUST_LIST_URLS`): the official C2PA trust list (Google's Pixel certificates) and the CAI interim
  list (Leica), concatenated and cached in the OS temp dir for 24 h; a stale cache is used if a refresh fails.
- c2patool treats an absolute Windows path for `--trust_anchors` as a URL ("URL scheme is not allowed"), so it runs
  with `cwd` set to the cache directory and only the file name.
- The server deletes uploads after analysis (not before) so c2patool can read the file.
- `AI` verdicts are not signature-checked: nobody forges an AI label onto their own image.

## Consequences
- Verified: Pixel 10 ×6 and Leica → Trusted; forged frog and self-signed laptop photo → untrusted → `UNKNOWN`.
- Without internet and without a cache, `REAL` is impossible (falls back to `UNKNOWN`).
- New external binary to install manually (see README).

## Alternatives considered
- Drop `REAL` entirely: rejected — signed camera captures are a cheap, reliable easy kill.
- Verify in-process with a C2PA library: not explored; c2patool already ships verification and trust handling.
