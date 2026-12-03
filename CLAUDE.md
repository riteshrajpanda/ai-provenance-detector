# AI Engineering & Development Guidelines — AI Provenance Detector

Rules Claude must follow in this repository.

**Project:** Chromium extension + Node.js/Express backend that checks image metadata (ExifTool) and C2PA content
credentials (c2patool) for proof an image is AI-generated or a real camera capture. It is the fast "easy kills"
first stage of a larger AI-detection project (trained image/audio models): it returns `AI` / `REAL` only on proof,
otherwise `UNKNOWN` so the model decides.

**Layout:** `server.js` (API), `ai-detect.js` (detection engine + provenance summary/history, tool resolution),
`extract-metadata.js` (CLI), `extension/` (`manifest.json`, `background.js` side panel/context menu, `popup.*` side
panel page, `styles.css`, `icons/`), `tests/` (+ `fixtures/`), `docs/decisions/` (decision records). Git-ignored:
`tools/` (exiftool, c2patool), `samples/` (test images), `uploads/` (server temp).

---

## 1. Zero Unsolicited Changes (Surgical Precision)

- **Strict Scope Boundaries:** Modify only the files, functions and lines required by the user's request.
- **Preserve Existing Code & Comments:** Never delete, rewrite or "clean up" unrelated comments, formatting or working
  code.
- **No Drive-by Refactoring:** No modernizing, re-architecting or optimizing outside the task unless asked. Report
  unrelated bugs instead of fixing them inline.
- **Match Existing Style:** Follow existing conventions, naming and structure (Biome config in `biome.json`).
- **Orphan Cleanup:** Remove only imports/variables/functions that *your own* change made obsolete.
- **Ask First:** before adding npm dependencies or external binaries, and before touching secrets or deployment.

---

## 2. Record Every Decision (`docs/decisions/`)

- Every non-obvious decision (design choice, trade-off, rule change, rejected alternative, workaround for a tool quirk)
  gets its own file in `docs/decisions/`, written **in the same change** that implements it.
- File name: `NNNN-short-kebab-title.md`, numbered sequentially. Add a line to the index in
  `docs/decisions/README.md`.
- Use the template in `docs/decisions/README.md` (Context / Decision / Consequences / Alternatives). Keep it short.
- Never rewrite an old decision. If it changes, write a new record and mark the old one
  `Status: Superseded by NNNN`.
- Obvious changes (typos, renames, small bug fixes) don't need a record — the commit message is enough.

---

## 3. Mandatory Real Test Cases (No Placeholders)

- **Coverage:** Every new function, feature or bugfix comes with real test cases in `tests/`, using Node's built-in
  test runner (`node:test` + `node:assert`, run with `node --test tests/`) — no new test dependencies.
- **Zero Dummy Tests:** No trivial assertions (`assert.ok(true)`, `!== undefined` without checking properties).
- **Scenarios for every change:**
  1. **Happy path:** valid input → exact expected output (e.g. ExifTool text fixture → `verdict: 'AI'`).
  2. **Edge cases:** empty/stripped metadata, missing tags, multiple manifests, boundary counts.
  3. **Failure modes:** invalid input, tool missing, network down, untrusted signature → asserted error/`UNKNOWN`.
- **Deterministic & Isolated:** Use ExifTool text fixtures and temp directories. No network in tests — stub `fetch`
  and child processes.
- **Verify:** Run the suite after every change; all tests must pass with zero regressions.

---

## 4. Best Coding Practices & Standards

### Architecture & Modularity
- **Separation of Concerns:** Detection rules stay in `ai-detect.js`; HTTP handling in `server.js`; UI in `popup.*`.
- **Config-Driven Behavior:** No hardcoded URLs, hosts, paths, timeouts or thresholds in logic — use environment
  variables with documented defaults (see README "Configuration").
- **Untrusted Input:** Image metadata is attacker-controlled. Validate anything taken from it (URLs → host allowlist,
  sizes, timeouts) before acting on it.

### JavaScript Standards
- `const` by default, `let` when reassigned, never `var`. CommonJS `require` at top of file, `node:` prefix for
  built-ins.
- JSDoc on all exported functions with `@param`, `@returns`, `@throws`.
- **Robust Error Handling:** No silent catches. Catch, log with context (`console.warn`/`console.error`), and rethrow or
  return a structured failure (e.g. downgrade to `UNKNOWN` with a reason).
- **Fail Safe:** When verification can't complete, never return a definite verdict — fall back to `UNKNOWN`.
- File names `kebab-case.js`, functions/variables `camelCase`, classes `PascalCase`.
- Run `npm run lint` (Biome); introduce no new findings.

---

## 5. Execution Workflow

1. **Analyze:** Read the relevant files, tests and decision records before changing code.
2. **Plan:** For large or risky changes, present a plan and get approval before coding.
3. **Implement:** Minimal, focused edits.
4. **Test:** Add/update tests per section 3.
5. **Record:** Add a decision record per section 2 if anything non-obvious was decided.
6. **Verify:** Run tests and lint; for UI changes, check the popup in a browser.

## Response Rules

- Be concise. No preamble.
- Show only changed lines/sections — do not echo entire files.
- Explain only non-obvious reasoning.
- After completing a task, stop. Do not chain into unrequested follow-ups.
