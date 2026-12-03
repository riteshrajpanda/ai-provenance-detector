# 0003. Follow remote C2PA manifests from allowlisted hosts

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
Adobe Firefly PNGs carry no embedded C2PA data — only an XMP `Provenance` URL
(`https://cai-manifests.adobe.com/manifests/...`). The detector returned "no proof" for a Firefly image whose remote
manifest says `trainedAlgorithmicMedia`, "Adobe Firefly Image 5".

## Decision
If a file has no embedded JUMBF/C2PA but has a provenance URL, fetch the manifest, pipe it to ExifTool on stdin, append
the output under `---- Remote C2PA Manifest ----`, and run the normal rules. Because the URL comes from untrusted
file metadata:
- `https` only; host must be in `REMOTE_MANIFEST_HOSTS` (default `cai-manifests.adobe.com`).
- `redirect: 'error'`, timeout `REMOTE_MANIFEST_TIMEOUT_MS` (default 5000), max 5 MB.
- On any failure: warn, add a reason, continue with local metadata (usually `UNKNOWN`).

Applies to both the server and the CLI.

## Consequences
- Firefly images are detected as `AI` when online; offline they fall back to `UNKNOWN`.
- The server makes outbound requests to Adobe containing the manifest ID from the image.

## Alternatives considered
- Offline only: rejected by the user — "if internet is available then go for it".
- Fetch any URL: rejected — lets a crafted image make the server request arbitrary/internal URLs (SSRF).
