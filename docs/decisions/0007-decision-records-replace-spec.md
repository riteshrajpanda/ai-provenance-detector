# 0007. Decision records + CLAUDE.md replace spec.md / AGENTS.md

- **Date:** 2026-12-03
- **Status:** Accepted

## Context
AGENTS.md required writing `spec.md` before any non-trivial change and treated anything not in it as out of scope. In
practice the spec was written after the design was agreed in chat or plan mode, nobody reviewed it before coding, and
it duplicated the plan, commit message and code comments. GEMINI.md and CLAUDE.md only pointed to AGENTS.md.

## Decision
- Remove `spec.md`, `AGENTS.md`, `GEMINI.md`. All agent rules live in `CLAUDE.md`, modelled on the
  AI-Powered-Disbursement-Engine guidelines and adapted to this JavaScript project.
- Each non-obvious decision is recorded as its own file in `docs/decisions/`, in the same change. Earlier spec.md
  content was migrated into records 0001–0006.
- Scope is set by the user's request, or by an approved plan for large/risky changes.

## Consequences
- Decisions are kept with their reasoning and rejected alternatives instead of as requirement lists.
- Gemini no longer has an auto-discovered rules file.
- CLAUDE.md now mandates `node:test` tests in `tests/`; none exist yet.

## Alternatives considered
- Keep spec.md only for user-written up-front specs: possible later; not needed now.
