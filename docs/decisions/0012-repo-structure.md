# 0012. Repo structure: `extension/`, `tools/`, `samples/`

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
Everything lived in the project root, and the root was loaded as the unpacked extension — so the browser also loaded
`node_modules` (94 MB), `exiftool_files` (35 MB), both tool binaries and test images. The ExifTool command was
hard-coded (`'exiftool.exe'`) in two files, relying on the root being the working directory or `extract.bat` putting it
on PATH. Leftovers from the old popup remained (`exifr`, `form-data`, `exifr.full.umd.js`, `test-upload.js`).

## Decision
- **`extension/`** holds only the extension (manifest, service worker, side panel page, styles, icons) and is what gets
  loaded unpacked.
- **`tools/`** (git-ignored) holds `exiftool.exe` + `exiftool_files/` and `c2patool.exe`. `resolveTool()` in
  `ai-detect.js` picks each tool as env var (`EXIFTOOL_CMD` / `C2PATOOL_CMD`) → `tools/` → bare name on PATH, so it
  works regardless of the working directory and on systems with tools installed globally. `extract.bat` is removed.
- **`samples/`** (git-ignored) holds personal test images; **`uploads/`** is only the server's temp folder.
- Removed unused dependencies `exifr` and `form-data`, and local leftovers.
- Backend files stay in the root: with three files, a `src/` folder adds path changes for little benefit.

## Consequences
- Users must re-load the extension from `extension/` (remove the old unpacked entry first).
- Existing setups with binaries in the root must move them to `tools/` (or set the env vars / PATH).

## Alternatives considered
- Keep everything in the root and add an ignore list: Chrome has no ignore list for unpacked extensions.
