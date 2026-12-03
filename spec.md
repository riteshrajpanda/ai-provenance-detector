# Specification - AI Provenance Detector Rename and Styling Updates

## Goal
Rename the Chromium extension UI and default popup from "Image Metadata Downloader" to "AI Provenance Detector" and update its style to be modern, colorful, and visually appealing.

## Affected Files
1. `popup.html` - Modify title and `<h1>` text.
2. `manifest.json` - Modify name and default_title attributes.
3. `styles.css` - Modify color palette, header typography (adding gradients), container styling (introducing modern shadows and borders), and button interactions/gradients.

## Requirements
- Change name to "AI Provenance Detector" in all user-facing interfaces and metadata.
- Retain all core features (file selection, extraction logic, metadata viewing, download functionality).
- Improve aesthetics:
  - Add gradient headers.
  - Revamp file selection input wrapper with a dashed interactive container.
  - Use rich Indigo/Emerald button gradients for actions.
  - Implement cohesive color hierarchy for AI status output.
  - Maintain minimal diffs and do not restructure HTML elements unnecessarily.
- Perform a backend server connection check immediately when a file is selected:
  - Call the server health check endpoint (`GET http://localhost:3000/`) with a short timeout.
  - If the server is offline or unreachable, display a warning in the status text (e.g., `Ready to extract metadata from <file> (⚠️ Backend server is offline)`) and keep/set the "Extract metadata" button disabled.
  - If the server is online, display the standard ready message and enable the "Extract metadata" button.
- Clear all residual UI states (including AI evidence details wrapper `aiDetails`) immediately when a new image is selected to prevent previous results from showing.
- Implement a dark mode visual theme:
  - Update root color scheme to dark.
  - Set a deep slate/navy gradient background for the body.
  - Apply a dark glassmorphic look to the main container.
  - Update primary text to white/off-white and secondary text to light gray.
  - Redesign the metadata output, file input wrapper, and status colors to match dark mode aesthetics.

# Specification - Metadata "Easy Kill" Verdicts and Remote C2PA Manifests

## Context
This detector is the fast first stage of a larger pipeline that uses trained image/audio models. It must only return a
definite verdict when metadata proves it; everything else is deferred to the models.

## Affected Files
1. `ai-detect.js` - Verdict logic, remote manifest helper.
2. `server.js` - Fetch remote manifest when present and analyze it together with the file metadata.
3. `extract-metadata.js` - Same remote manifest behavior for the CLI; print the verdict.
4. `popup.js` - Display the verdict.

## Requirements
- `analyzeAI` returns a new field `verdict`: `'AI' | 'REAL' | 'UNKNOWN'`. Existing fields are kept.
  - `AI`: any HIGH rule matched (IPTC/C2PA digital source type `trainedAlgorithmicMedia` or
    `compositeWithTrainedAlgorithmicMedia`, known AI software agent, Stable Diffusion parameters).
  - `REAL`: no AI evidence, and a C2PA action assertion (`Actions Digital Source Type`) declares `digitalCapture` or
    `computationalCapture` (IPTC term for smartphone computational photography).
    Plain XMP/IPTC `Digital Source Type` is NOT trusted for `REAL` because anyone can write it unsigned.
  - `UNKNOWN`: everything else (no metadata, stripped metadata, C2PA without an AI or capture claim). Defer to the model.
- Removed false positives:
  - `c2pa.created` alone is no longer AI evidence. Per the C2PA spec, cameras also record `c2pa.created`
    (with `digitalCapture`); there is no standard `c2pa.captured` action.
  - C2PA/JUMBF presence without an AI claim is informational only (reason text), not AI evidence.
- Remote manifests (e.g. Adobe Firefly):
  - If the file has no embedded JUMBF/C2PA data but has an XMP `Provenance` (dcterms:provenance) URL, fetch it.
  - Only `https` URLs whose host is in `REMOTE_MANIFEST_HOSTS` (comma-separated env var,
    default `cai-manifests.adobe.com`) are fetched, to prevent the server being used to request arbitrary URLs.
  - Timeout from `REMOTE_MANIFEST_TIMEOUT_MS` (default 5000). Responses over 5 MB are rejected.
  - The manifest is parsed by piping it to ExifTool on stdin; its output is appended to the metadata text under a
    `---- Remote C2PA Manifest ----` header and analyzed with the same rules.
  - If offline, blocked or failing: log a warning, add a reason, and continue with the file's own metadata
    (verdict normally `UNKNOWN`).
- Popup/CLI: `AI` → "AI Generated", `REAL` → "Verified camera capture", `UNKNOWN` → "No metadata proof — needs model".

# Specification - C2PA Signature Trust Check for REAL Verdicts

## Context
Anyone can sign a C2PA manifest claiming `digitalCapture` with a self-made certificate (verified: an AI image signed
with c2patool's test cert got `REAL`). `REAL` must only be returned when the signer is on an official trust list.

## Affected Files
1. `ai-detect.js` - Trust list caching and c2patool verification.
2. `server.js` / `extract-metadata.js` - Pass the image path so it can be verified (server deletes the upload after).
3. `.gitignore` - Ignore the local `c2patool.exe` binary (same as `exiftool.exe`).

## Requirements
- Only runs when the metadata verdict is `REAL`. `AI` verdicts are not affected (a self-applied AI label is accepted).
- Binary: `C2PATOOL_CMD` env var, default `c2patool.exe` on Windows / `c2patool` elsewhere (on PATH or project folder).
- Trust anchors: PEM files from `C2PA_TRUST_LIST_URLS` (comma-separated), default:
  - `https://raw.githubusercontent.com/c2pa-org/conformance-public/main/trust-list/C2PA-TRUST-LIST.pem` (official C2PA)
  - `https://contentcredentials.org/trust/anchors.pem` (CAI interim list; needed for e.g. Leica)
  - Concatenated and cached in the OS temp dir for 24 h. If a refresh fails, a stale cache is used.
- Run `c2patool <image> trust --trust_anchors <file>` and read `validation_state` from its JSON output.
  - c2patool rejects absolute Windows paths for `--trust_anchors` ("URL scheme is not allowed"), so it is run with
    `cwd` set to the cache directory and given the file name only.
- `validation_state === 'Trusted'` → keep `REAL`, add reason. Anything else (untrusted, invalid, no internet and no
  cache, c2patool missing/failing, no embedded manifest) → downgrade to `UNKNOWN` with a reason, and log a warning
  for errors.

