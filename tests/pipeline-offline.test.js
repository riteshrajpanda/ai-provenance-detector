// Failure modes of analyzeWithRemoteManifest with no network and no c2patool.
// Env must be set before ai-detect.js is loaded (config is read at module load).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-detect-offline-'));
process.env.TEMP = tempDir;
process.env.TMP = tempDir;
process.env.TMPDIR = tempDir;
process.env.C2PATOOL_CMD = path.join(tempDir, 'missing-c2patool.exe');

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeWithRemoteManifest, fetchRemoteManifestBytes } = require('../ai-detect');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const realFetch = globalThis.fetch;
let fetchCalls = [];

test.beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, options) => {
    fetchCalls.push({ url: String(url), options });
    throw new Error('network disabled in tests');
  };
});

test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('REAL candidate is downgraded to UNKNOWN when trust lists and c2patool are unavailable', async () => {
  const imagePath = path.join(tempDir, 'pixel.jpg');
  fs.writeFileSync(imagePath, 'not really an image');
  const { ai, provenance } = await analyzeWithRemoteManifest(fixture('pixel10.exiftool.txt'), 'exiftool', imagePath);
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.match(ai.reasons.at(-1), /^C2PA signature could not be verified \(c2patool could not run/);
  assert.equal(provenance.summary, 'Has content credentials, but they could not be verified right now.');
  assert.deepEqual(provenance.history, []);
  assert.equal(provenance.validationState, null);
});

test('REAL candidate without a file path is downgraded', async () => {
  const { ai } = await analyzeWithRemoteManifest(fixture('pixel10.exiftool.txt'), 'exiftool');
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.reasons.at(-1), 'C2PA signature could not be verified (no image file path given)');
});

test('AI verdict does not depend on c2patool or the network', async () => {
  const { ai, provenance } = await analyzeWithRemoteManifest(fixture('chatgpt.exiftool.txt'), 'exiftool');
  assert.equal(ai.verdict, 'AI');
  assert.equal(provenance.summary, 'Made with ChatGPT / OpenAI — according to its metadata.');
  assert.equal(fetchCalls.length, 0);
});

test('remote manifest on a disallowed host is never fetched', async () => {
  const text = '---- XMP-dcterms ----\nProvenance                      : http://127.0.0.1:8080/secret\n';
  const { ai } = await analyzeWithRemoteManifest(text, 'exiftool', path.join(tempDir, 'x.png'));
  assert.equal(fetchCalls.length, 0);
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.match(ai.reasons.at(-1), /host not in REMOTE_MANIFEST_HOSTS: http:\/\/127\.0\.0\.1/);
});

test('allowlisted remote manifest that fails to download falls back to UNKNOWN', async () => {
  const { ai, provenance } = await analyzeWithRemoteManifest(fixture('firefly-local.exiftool.txt'), 'exiftool');
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].options.redirect, 'error');
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.reasons.at(-1), 'Remote C2PA manifest could not be checked (network disabled in tests)');
  assert.equal(provenance.summary, 'Has content credentials, but they could not be verified right now.');
});

test('fetchRemoteManifestBytes rejects https on other hosts and oversized manifests', async () => {
  await assert.rejects(fetchRemoteManifestBytes('https://evil.example.com/m'), /host not in REMOTE_MANIFEST_HOSTS/);
  globalThis.fetch = async () => new Response('x', { headers: { 'content-length': String(6 * 1024 * 1024) } });
  await assert.rejects(fetchRemoteManifestBytes('https://cai-manifests.adobe.com/manifests/x'), /manifest too large/);
  globalThis.fetch = async () => new Response('nope', { status: 404 });
  await assert.rejects(fetchRemoteManifestBytes('https://cai-manifests.adobe.com/manifests/x'), /HTTP 404/);
});
