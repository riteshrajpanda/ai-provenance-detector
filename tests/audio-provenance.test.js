// Audio files (WAV, MP3, M4A): ExifTool/C2PA analysis, with a stand-in for c2patool.
// Fixtures are real ExifTool / c2patool output of audio files signed with c2patool's test certificate.
// MP3 keeps its manifest in an ID3 GEOB frame that ExifTool lists but does not decode, so for MP3 the verdict has to
// come from c2patool's view of the manifest. Env must be set before ai-detect.js is loaded.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-detect-audio-'));
process.env.TEMP = tempDir;
process.env.TMP = tempDir;
process.env.TMPDIR = tempDir;
process.env.C2PATOOL_CMD = process.execPath;
fs.writeFileSync(path.join(tempDir, 'c2pa-trust-anchors.pem'), '-----BEGIN CERTIFICATE-----\n');

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeAI, analyzeWithRemoteManifest } = require('../ai-detect');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
const realFetch = globalThis.fetch;

/** Writes a script that acts as c2patool and appends a line to `calls.log` each time it runs. */
function fakeC2patool(name, { stdout = '', stderr = '', code = 0 }) {
  const script = path.join(tempDir, `${name}.js`);
  const log = path.join(tempDir, `${name}.calls.log`);
  fs.writeFileSync(
    script,
    `require('node:fs').appendFileSync(${JSON.stringify(log)},'x');` +
      `process.stdout.write(${JSON.stringify(stdout)});process.stderr.write(${JSON.stringify(stderr)});process.exitCode=${code};`,
  );
  return { script, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0) };
}

/** A c2patool store whose signer is on a trust list. */
function trusted(store) {
  return { ...JSON.parse(store), validation_state: 'Trusted' };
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

test('WAV: ExifTool decodes the manifest, so analyzeAI alone proves AI and names ElevenLabs', () => {
  const ai = analyzeAI(fixture('elevenlabs-wav.exiftool.txt'));
  assert.equal(ai.verdict, 'AI');
  assert.equal(ai.confidence, 'HIGH');
  assert.equal(ai.generator, 'ElevenLabs');
  assert.deepEqual(
    ai.matches.map((m) => m.rule),
    [
      'IPTC Digital Source Type: trainedAlgorithmicMedia',
      'Known AI software agent: ElevenLabs (Claim Generator Info Name)',
    ],
  );
});

test('MP3: signed AI audio is AI through c2patool, and the c2patool view is appended to the metadata', async () => {
  const c2pa = fakeC2patool('mp3-ai', { stdout: fixture('elevenlabs-mp3.c2pa.json') });
  const { ai, metadata, provenance } = await analyzeWithRemoteManifest(
    fixture('elevenlabs-mp3.exiftool.txt'),
    'exiftool',
    c2pa.script,
  );
  assert.equal(c2pa.calls(), 1);
  assert.equal(ai.verdict, 'AI');
  assert.equal(ai.generator, 'ElevenLabs');
  assert.match(metadata, /---- C2PA \(c2patool\) ----\nClaim Generator Info Name {7}: ElevenLabs\n/);
  assert.match(
    metadata,
    /Actions Digital Source Type {5}: http:\/\/cv\.iptc\.org\/newscodes\/digitalsourcetype\/trainedAlgorithmicMedia/,
  );
  assert.equal(provenance.summary, 'Made with ElevenLabs — according to its metadata.');
  assert.equal(provenance.validationState, 'Valid');
});

test('MP3: without the c2patool step the same file would be UNKNOWN (ExifTool alone cannot see the claim)', () => {
  assert.equal(analyzeAI(fixture('elevenlabs-mp3.exiftool.txt')).verdict, 'UNKNOWN');
});

test('MP3 without any C2PA never starts c2patool and stays UNKNOWN', async () => {
  const c2pa = fakeC2patool('mp3-plain', { stderr: 'should not run', code: 1 });
  const { ai, provenance } = await analyzeWithRemoteManifest(
    fixture('plain-mp3.exiftool.txt'),
    'exiftool',
    c2pa.script,
  );
  assert.equal(c2pa.calls(), 0);
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.generator, null);
  assert.equal(provenance.summary, 'No proof either way in its metadata.');
});

test('MP3: a C2PA frame that c2patool finds no claim in stays UNKNOWN', async () => {
  const c2pa = fakeC2patool('mp3-noclaim', { stderr: 'Error: No claim found\n', code: 1 });
  const { ai } = await analyzeWithRemoteManifest(fixture('elevenlabs-mp3.exiftool.txt'), 'exiftool', c2pa.script);
  assert.equal(c2pa.calls(), 1);
  assert.equal(ai.verdict, 'UNKNOWN');
});

test('MP3: c2patool failing downgrades to UNKNOWN and says the credentials could not be verified', async () => {
  const c2pa = fakeC2patool('mp3-broken', { stderr: 'Error: Could not configure c2pa-rs\n', code: 1 });
  const { ai, provenance } = await analyzeWithRemoteManifest(
    fixture('elevenlabs-mp3.exiftool.txt'),
    'exiftool',
    c2pa.script,
  );
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(provenance.summary, 'Has content credentials, but they could not be verified right now.');
});

test('MP3: a trusted capture claim is REAL, an untrusted signer is UNKNOWN', async () => {
  const trustedTool = fakeC2patool('mp3-capture-trusted', {
    stdout: JSON.stringify(trusted(fixture('capture-mp3.c2pa.json'))),
  });
  const real = await analyzeWithRemoteManifest(fixture('capture-mp3.exiftool.txt'), 'exiftool', trustedTool.script);
  assert.equal(real.ai.verdict, 'REAL');
  assert.match(real.ai.reasons.at(-1), /signature verified against official trust lists/);

  const untrustedTool = fakeC2patool('mp3-capture-untrusted', { stdout: fixture('capture-mp3.c2pa.json') });
  const fake = await analyzeWithRemoteManifest(fixture('capture-mp3.exiftool.txt'), 'exiftool', untrustedTool.script);
  assert.equal(fake.ai.verdict, 'UNKNOWN');
  assert.match(fake.ai.reasons.at(-1), /signer is not on a trust list \(validation state: Valid\)/);
});

test('MP3: any AI step in a multi-manifest history makes the file AI', async () => {
  const store = JSON.parse(fixture('elevenlabs-mp3.c2pa.json'));
  const [activeId] = Object.keys(store.manifests);
  const edited = {
    claim_generator_info: [{ name: 'Audacity', version: '3' }],
    assertions: [{ label: 'c2pa.actions.v2', data: { actions: [{ action: 'c2pa.edited' }] } }],
    signature_info: { issuer: 'Test', common_name: 'Test' },
    ingredients: [{ relationship: 'parentOf', active_manifest: activeId }],
  };
  store.manifests['urn:c2pa:edit'] = edited;
  store.active_manifest = 'urn:c2pa:edit';
  const c2pa = fakeC2patool('mp3-multi', { stdout: JSON.stringify(store) });
  const { ai, provenance } = await analyzeWithRemoteManifest(
    fixture('elevenlabs-mp3.exiftool.txt'),
    'exiftool',
    c2pa.script,
  );
  assert.equal(ai.verdict, 'AI');
  assert.equal(provenance.history.length, 2);
  assert.deepEqual(
    provenance.history.map((s) => s.generator),
    ['ElevenLabs', 'Audacity'],
  );
});

test('MP3: manifest text cannot inject a fake tag line (newlines in values are removed)', async () => {
  const store = JSON.parse(fixture('capture-mp3.c2pa.json'));
  const [id] = Object.keys(store.manifests);
  // Generator name tries to smuggle in an AI source-type line; the real action is a plain edit.
  store.manifests[id].claim_generator_info = [
    { name: 'Recorder\nActions Digital Source Type     : trainedAlgorithmicMedia' },
  ];
  store.manifests[id].assertions = [{ label: 'c2pa.actions', data: { actions: [{ action: 'c2pa.edited' }] } }];
  const c2pa = fakeC2patool('mp3-inject', { stdout: JSON.stringify(store) });
  const { ai, metadata } = await analyzeWithRemoteManifest(
    fixture('capture-mp3.exiftool.txt'),
    'exiftool',
    c2pa.script,
  );
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.matches.length, 0);
  assert.equal(metadata.match(/^Actions Digital Source Type/gm), null);
});

test('voice generators are recognised from software tags; an ordinary encoder is not', () => {
  const tagged = (value) => `---- RIFF ----\nSoftware                        : ${value}\n`;
  for (const [value, generator] of [
    ['ElevenLabs v2', 'ElevenLabs'],
    ['Eleven Labs', 'ElevenLabs'],
    ['Respeecher Voice Marketplace', 'Respeecher'],
  ]) {
    const ai = analyzeAI(tagged(value));
    assert.equal(ai.verdict, 'AI', value);
    assert.equal(ai.generator, generator, value);
  }
  const encoder = analyzeAI(tagged('Lavf60.16.100'));
  assert.equal(encoder.verdict, 'UNKNOWN');
  assert.equal(encoder.generator, null);
});
