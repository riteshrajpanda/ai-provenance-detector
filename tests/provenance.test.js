const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { analyzeAI, parseExifToolOutput, buildHistory, describeResult } = require('../ai-detect');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const store = (name) => JSON.parse(fixture(`${name}.c2pa.json`));

test('buildHistory: Pixel 10 chain is ordered oldest first with labels and kinds', () => {
  const history = buildHistory(store('pixel10'));
  assert.equal(history.length, 2);
  assert.deepEqual(history[0], {
    signer: 'Google LLC',
    app: 'Pixel Camera',
    generator: 'Google C2PA SDK for Android',
    time: '2025-08-27T02:01:08+00:00',
    kind: 'capture',
    actions: [{ label: 'Created', source: 'Camera capture (computational)', softwareAgent: null }],
  });
  assert.equal(history[1].app, 'Google Media Processing Services');
  assert.equal(history[1].kind, null);
  assert.deepEqual(
    history[1].actions.map((a) => [a.label, a.source]),
    [
      ['Opened', null],
      ['Re-encoded', 'Enhanced'],
    ],
  );
});

test('buildHistory: Firefly is one AI step with its software agent', () => {
  const [step] = buildHistory(store('firefly'));
  assert.equal(step.kind, 'ai');
  assert.equal(step.signer, 'Adobe Inc.');
  assert.deepEqual(step.actions, [
    { label: 'Created', source: 'AI-generated', softwareAgent: 'Adobe Firefly Image 5' },
  ]);
});

test('buildHistory: follows componentOf ingredients and handles manifests without actions or time', () => {
  const history = buildHistory(store('leica-photoshop'));
  assert.equal(history.length, 2);
  assert.equal(history[0].app, 'LEICA M11-P');
  assert.equal(history[0].generator, 'M11-P/2.0.0b');
  assert.equal(history[0].time, null);
  assert.deepEqual(history[0].actions, []);
  assert.deepEqual(
    history[1].actions.map((a) => a.label),
    ['Opened', 'Colour adjusted', 'Filtered'],
  );
});

test('buildHistory: empty, missing and cyclic stores do not crash', () => {
  assert.deepEqual(buildHistory(null), []);
  assert.deepEqual(buildHistory({}), []);
  assert.deepEqual(buildHistory({ active_manifest: 'missing', manifests: {} }), []);
  const cyclic = {
    active_manifest: 'a',
    manifests: {
      a: { ingredients: [{ relationship: 'parentOf', active_manifest: 'b' }] },
      b: { ingredients: [{ relationship: 'parentOf', active_manifest: 'a' }] },
    },
  };
  assert.equal(buildHistory(cyclic).length, 2);
});

test('buildHistory: unknown actions and source types fall back to readable text', () => {
  const s = {
    active_manifest: 'm',
    manifests: {
      m: {
        assertions: [
          {
            label: 'c2pa.actions',
            data: { actions: [{ action: 'com.example.magic_fix', digitalSourceType: 'http://x/newType' }] },
          },
        ],
      },
    },
  };
  assert.deepEqual(buildHistory(s)[0].actions, [
    { label: 'Com example magic fix', source: 'newType', softwareAgent: null },
  ]);
});

function describe(exifFixture, storeName, verdictOverride, c2paError) {
  const text = fixture(exifFixture);
  const ai = analyzeAI(text);
  if (verdictOverride) ai.verdict = verdictOverride;
  const s = storeName ? store(storeName) : null;
  return describeResult(ai, parseExifToolOutput(text), s, buildHistory(s), c2paError || null);
}

test('describeResult: AI with trusted credentials names the tool and signer', () => {
  const r = describe('chatgpt.exiftool.txt', 'chatgpt');
  assert.equal(r.summary, 'Made with ChatGPT / OpenAI (gpt-image) — signed by OpenAI OpCo, LLC.');
  assert.equal(r.facts.tool, 'ChatGPT / OpenAI (gpt-image)');
  assert.equal(r.facts.signedBy, 'OpenAI OpCo, LLC (verified)');
  assert.equal(r.facts.date, '2026-08-01T13:16:41.551861+00:00');
});

test('describeResult: AI from metadata only says so', () => {
  const r = describe('chatgpt.exiftool.txt', null);
  assert.equal(r.summary, 'Made with ChatGPT / OpenAI — according to its metadata.');
  assert.equal(r.facts.signedBy, undefined);
});

test('describeResult: REAL names the camera and the verified signer', () => {
  const r = describe('pixel10.exiftool.txt', 'pixel10');
  assert.equal(r.summary, 'Taken on Google Pixel 10 Pro XL — camera signature verified (Google LLC).');
  assert.equal(r.facts.camera, 'Google Pixel 10 Pro XL');
  assert.equal(r.facts.date, '2025-08-27T02:01:08+00:00');
});

test('describeResult: stripped image explains why there is nothing to check', () => {
  const r = describe('stripped.exiftool.txt', null);
  assert.match(r.summary, /^No metadata to check/);
  assert.deepEqual(r.facts, {});
});

test('describeResult: untrusted signer is called out', () => {
  const r = describe('canon-no-c2pa.exiftool.txt', 'self-signed-capture', 'UNKNOWN');
  assert.equal(r.summary, "Has content credentials, but the signer isn't on a trust list.");
  assert.equal(r.facts.signedBy, 'C2PA Test Signing Cert (not on a trust list)');
});

test('describeResult: trusted credentials without a claim (edited Leica photo)', () => {
  const r = describe('canon-no-c2pa.exiftool.txt', 'leica-photoshop', 'UNKNOWN');
  assert.match(r.summary, /^Has trusted content credentials, but they don't say/);
});

test('describeResult: verification error and plain no-proof cases', () => {
  assert.equal(
    describe('pixel10.exiftool.txt', null, 'UNKNOWN', 'offline').summary,
    'Has content credentials, but they could not be verified right now.',
  );
  assert.equal(describe('canon-no-c2pa.exiftool.txt', null).summary, 'No proof either way in its metadata.');
  assert.equal(describe('canon-no-c2pa.exiftool.txt', null).facts.camera, 'Canon EOS 40D');
});
