# 0001. Metadata stage returns AI / REAL / UNKNOWN

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
This detector is the fast "easy kills" first stage of a larger project that uses trained image/audio models.
It originally returned HIGH / MEDIUM / LOW confidence, and MEDIUM set `isAI: true` — a guess treated like proof.
Testing showed MEDIUM firing on real photos (a Photoshop-edited Leica M11-P photo, an Adobe C2PA test file).

## Decision
`analyzeAI` returns `verdict`:
- `AI` — metadata proves AI generation (IPTC/C2PA `trainedAlgorithmicMedia` or
  `compositeWithTrainedAlgorithmicMedia`, known AI software agent, Stable Diffusion parameters).
- `REAL` — a trusted signed camera-capture claim (see 0002, 0004).
- `UNKNOWN` — everything else; the model decides.

C2PA data with no AI or capture claim is reported as an informational reason only. Old fields (`isAI`, `confidence`,
...) are kept for compatibility.

## Consequences
- No false "maybe AI" results; more images go to the model.
- Stripped metadata (WhatsApp, screenshots, most social sites) always gives `UNKNOWN` — metadata can't help there.
- Rule 6 (MEDIUM creator-tool check) remains but is unreachable, because Rule 3 already checks the same tags at HIGH.

## Alternatives considered
- Keep MEDIUM as a soft signal: rejected — downstream code would treat it as a verdict.
