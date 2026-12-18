# 0014. Extension takes audio (and MP4/MOV)

- **Date:** 2026-12-18
- **Status:** Accepted

## Context
Decision 0013 made the backend decide audio files, but the side panel only accepted images: the picker was
`image/*`, the preview was an `<img>`, and right-click worked on images only. Right-clicked files are downloaded in the
panel, and the backend (and c2patool) need a file extension; for blobs without one the old code used the MIME subtype,
which for `audio/mpeg` gives `mpeg`, not `mp3`.

## Decision
- Picker accepts `image/*`, `audio/*`, MP4 and MOV; right-click menu on `image`, `audio` and `video`. MP4/MOV are
  included because c2patool reads them and the audio track of a video is part of the project; no new backend code.
- Preview is an `<audio>` / `<video>` player for those types (`extension/media-types.js`, a small script that is also a
  CommonJS module so `node --test` can test it).
- Extension for a blob without one comes from a MIME map (`audio/mpeg` -> `mp3`, `audio/mp4` -> `m4a`, ...); unknown
  types get no made-up extension. An empty MIME type falls back to the file name.
- Files over 50 MB are refused in the panel with a clear message (same limit as the backend upload limit).
- A `blob:` URL that cannot be read (streaming sites use a MediaSource blob with no file behind it) fails with a hint to
  download the file and drop it in.
- Status for a verified `REAL` non-image says "recording" instead of "camera capture".

## Consequences
- Updates the limitation in 0013 ("extension UI is image-only").
- Right-click on YouTube/Instagram video usually fails or gives `UNKNOWN`: nothing to read, and re-encoded media has no
  manifest. Dropping a downloaded file works.
- Existing installs must **Reload** the extension so the right-click menu is re-created for audio/video.
- The panel logic is not unit-tested (DOM); it was checked in Chrome with Playwright using the real extension, backend and
  a signed MP3/WAV, per 0010.

## Alternatives considered
- Audio only, no video: video is the same code path, and it is where YouTube/Instagram clips live.
- Streaming the audio from the page to the backend: needs a native downloader or tab capture; out of scope for a
  metadata stage.
