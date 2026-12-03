# 0005. Server omits ExifTool's System group

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
The popup's raw metadata showed the multer temp file name, the server's `uploads/` path and upload timestamps. These
describe the server's temporary copy, not the user's image, and leak a server path.

## Decision
The server's `/extract` ExifTool call adds `--System:all`. The CLI (`extract-metadata.js`) keeps the System group,
because there it describes the user's real file.

## Consequences
- Downloaded metadata from the extension no longer contains file name/size/dates from the System group.
- Verdicts are unaffected: `ai-detect.js` already ignores the System group.

## Alternatives considered
- Rewrite the temp name to the original file name: more code for data with no detection value.
