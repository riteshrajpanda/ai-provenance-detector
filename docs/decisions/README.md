# Decision Records

One file per decision, numbered in order. Never edit an accepted decision's substance — write a new record and mark
the old one `Status: Superseded by NNNN`.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-three-way-verdict.md) | Metadata stage returns `AI` / `REAL` / `UNKNOWN` — no "maybe AI" | Accepted |
| [0002](0002-c2pa-created-is-not-ai-evidence.md) | `c2pa.created` alone is not AI evidence; trust capture claims only from C2PA | Accepted |
| [0003](0003-follow-remote-c2pa-manifests.md) | Follow remote C2PA manifests from allowlisted hosts | Accepted |
| [0004](0004-real-requires-trusted-signature.md) | `REAL` requires a trusted C2PA signature (c2patool + trust lists) | Accepted |
| [0005](0005-server-omits-system-metadata.md) | Server omits ExifTool's System group | Accepted |
| [0006](0006-popup-ui-layout.md) | Popup UI layout and verdict styling | Partly superseded by 0008 |
| [0007](0007-decision-records-replace-spec.md) | Decision records + CLAUDE.md replace spec.md / AGENTS.md | Accepted |
| [0008](0008-side-panel-and-right-click.md) | Side panel, right-click "Check provenance", `<all_urls>` | Accepted (blob: part superseded by 0011) |
| [0009](0009-result-card-from-c2patool.md) | Plain-language result card and history from c2patool | Accepted |
| [0010](0010-tests-and-icons.md) | Test setup (node:test, fixtures, stubs) and generated icons | Accepted |
| [0011](0011-read-blob-images-in-page.md) | Read right-clicked `blob:` images (e.g. ChatGPT) inside the page | Accepted |
| [0012](0012-repo-structure.md) | Repo structure: `extension/`, `tools/` (+ tool resolution), `samples/` | Accepted |
| [0013](0013-audio-provenance.md) | Audio provenance: same rules on WAV/MP3/M4A, MP3 read through c2patool | Accepted |
| [0014](0014-extension-audio-support.md) | Extension takes audio (and MP4/MOV): picker, preview, right-click | Accepted |

## Template

```markdown
# NNNN. Title

- **Date:** YYYY-MM-DD
- **Status:** Accepted | Superseded by NNNN

## Context
What problem or evidence prompted this.

## Decision
What we do now.

## Consequences
What follows — good and bad, limits, follow-ups.

## Alternatives considered
What we rejected and why.
```
