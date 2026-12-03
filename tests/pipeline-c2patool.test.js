// analyzeWithRemoteManifest / readC2paStore with a stand-in for c2patool.
// C2PATOOL_CMD is Node itself; the "image path" is a small script that prints what c2patool would print.
// A fresh fake trust-list cache avoids any download. Env must be set before ai-detect.js is loaded.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-detect-c2pa-'));
process.env.TEMP = tempDir;
process.env.TMP = tempDir;
process.env.TMPDIR = tempDir;
process.env.C2PATOOL_CMD = process.execPath;
fs.writeFileSync(path.join(tempDir, 'c2pa-trust-anchors.pem'), '-----BEGIN CERTIFICATE-----\n');

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeWithRemoteManifest, readC2paStore } = require('../ai-detect');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const realFetch = globalThis.fetch;

/** Writes a script that acts as c2patool: prints `stdout`/`stderr` and exits with `code`. */
function fakeC2patool(name, { stdout = '', stderr = '', code = 0 }) {
  const script = path.join(tempDir, `${name}.js`);
  fs.writeFileSync(
    script,
    `process.stdout.write(${JSON.stringify(stdout)});process.stderr.write(${JSON.stringify(stderr)});process.exitCode=${code};`,
  );
  return script;
}

test.before(() => {
  globalThis.fetch = async () => {
    throw new Error('network disabled in tests');
  };
});

test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('readC2paStore: "No claim found" means no C2PA → null', async () => {
  const script = fakeC2patool('no-claim', { stderr: 'Error: No claim found\n', code: 1 });
  assert.equal(await readC2paStore(script), null);
});

test('readC2paStore: other c2patool errors are thrown with their first line', async () => {
  const script = fakeC2patool('broken', { stderr: 'Error: Could not configure c2pa-rs\nCaused by: x\n', code: 1 });
  await assert.rejects(readC2paStore(script), { message: 'Error: Could not configure c2pa-rs' });
});

test('readC2paStore: unparseable output is an error', async () => {
  const script = fakeC2patool('garbage', { stdout: 'not json' });
  await assert.rejects(readC2paStore(script), /could not parse c2patool output/);
});

test('Pixel 10 with a trusted signature stays REAL and gets a two-step history', async () => {
  const script = fakeC2patool('pixel-trusted', { stdout: fixture('pixel10.c2pa.json') });
  const { ai, provenance } = await analyzeWithRemoteManifest(fixture('pixel10.exiftool.txt'), 'exiftool', script);
  assert.equal(ai.verdict, 'REAL');
  assert.equal(ai.reasons.at(-1), 'C2PA signature verified against official trust lists (signer trusted)');
  assert.equal(provenance.validationState, 'Trusted');
  assert.equal(provenance.summary, 'Taken on Google Pixel 10 Pro XL — camera signature verified (Google LLC).');
  assert.deepEqual(
    provenance.history.map((s) => s.app),
    ['Pixel Camera', 'Google Media Processing Services'],
  );
});

test('capture claim signed by an untrusted certificate becomes UNKNOWN', async () => {
  const untrusted = { ...JSON.parse(fixture('pixel10.c2pa.json')), validation_state: 'Valid' };
  const script = fakeC2patool('pixel-untrusted', { stdout: JSON.stringify(untrusted) });
  const { ai, provenance } = await analyzeWithRemoteManifest(fixture('pixel10.exiftool.txt'), 'exiftool', script);
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.match(ai.reasons.at(-1), /^C2PA signer is not on a trust list \(validation state: Valid\)/);
  assert.equal(provenance.summary, "Has content credentials, but the signer isn't on a trust list.");
});

test('capture claim the tool cannot find becomes UNKNOWN', async () => {
  const script = fakeC2patool('pixel-no-claim', { stderr: 'Error: No claim found\n', code: 1 });
  const { ai } = await analyzeWithRemoteManifest(fixture('pixel10.exiftool.txt'), 'exiftool', script);
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.reasons.at(-1), 'C2PA signature could not be verified (c2patool found no claim)');
});

test('AI image with embedded C2PA gets signer and history from c2patool', async () => {
  const script = fakeC2patool('chatgpt', { stdout: fixture('chatgpt.c2pa.json') });
  const { ai, provenance } = await analyzeWithRemoteManifest(fixture('chatgpt.exiftool.txt'), 'exiftool', script);
  assert.equal(ai.verdict, 'AI');
  assert.equal(provenance.summary, 'Made with ChatGPT / OpenAI (gpt-image) — signed by OpenAI OpCo, LLC.');
  assert.equal(provenance.history[0].kind, 'ai');
});

test('image without C2PA never runs c2patool', async () => {
  const script = fakeC2patool('should-not-run', { stdout: fixture('pixel10.c2pa.json') });
  const { provenance } = await analyzeWithRemoteManifest(fixture('canon-no-c2pa.exiftool.txt'), 'exiftool', script);
  assert.equal(provenance.validationState, null);
  assert.deepEqual(provenance.history, []);
});
