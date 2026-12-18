# 0013. Audio provenance: same rules on WAV/MP3/M4A, MP3 read through c2patool

- **Date:** 2026-12-18
- **Status:** Accepted

## Context
The audio half of the larger project needs a provenance "easy kill" like the image one. c2patool reads C2PA in `wav`,
`mp3`, `m4a` and `mp4`, and some voice generators sign their output (ElevenLabs, Respeecher). Tested with audio signed by
c2patool's test certificate:
- WAV and M4A: ExifTool decodes the manifest (JUMBF/CBOR groups), so the existing rules already work.
- MP3: the manifest sits in an ID3 `GEOB` frame (`GEOB-Mime: application/c2pa`) that ExifTool lists but does not
  decode. The engine only ran c2patool when it saw a JUMBF/CBOR group, so a signed MP3 came back `UNKNOWN`.

## Decision
- Same rules and verdicts for audio; `POST /extract` and the CLI accept audio files with no format check (the upload keeps
  its short extension, which c2patool needs).
- An embedded manifest is also recognised from `GEOB-Mime: application/c2pa` (`hasUndecodedC2pa`). For such files the
  c2patool store is rendered as ExifTool-style text (`c2paStoreToExifText`: claim generator, action, digital source type,
  software agent) and appended to the metadata, so `analyzeAI` applies the same rules to it. Control characters are
  removed from values, because they come from the file and must not start a fake tag line.
- c2patool now runs before `analyzeAI` (pure reorder, images behave as before). The `REAL` trust check is unchanged.
- Added `ElevenLabs` and `Respeecher` to the AI software patterns (both announced C2PA on generated audio).

## Consequences
- A file straight from a signing generator is `AI`. Audio re-encoded by YouTube, Instagram or a messenger loses the
  manifest and is `UNKNOWN`: this stage cannot help with those clips, the audio model has to.
- Watermarks (SynthID, AudioSeal) are detectors, not metadata, and are not part of this stage.
- Extension UI is still image-only (file picker, preview, right-click); audio works through the API and CLI.
- Fixtures are real ExifTool/c2patool output of audio signed with the test certificate, so the signer is `Valid`, never
  `Trusted`, until tested with a real generator's file.

## Alternatives considered
- Parse the GEOB frame ourselves: duplicates c2patool and the C2PA spec.
- Always run c2patool on every upload: slower for the common unsigned case, and c2patool fetches remote manifests itself
  (see 0003), so it is only run when the file shows a manifest or one we downloaded.
