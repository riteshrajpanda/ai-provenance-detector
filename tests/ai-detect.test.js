const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { analyzeAI, parseExifToolOutput, findRemoteManifestUrl } = require('../ai-detect');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('parseExifToolOutput: reads groups, keys and values', () => {
  const tags = parseExifToolOutput('---- IFD0 ----\nMake                            : Google\n');
  assert.deepEqual(tags, [{ group: 'IFD0', key: 'Make', value: 'Google' }]);
});

test('analyzeAI: ChatGPT image is AI with generator and deduplicated reasons', () => {
  const ai = analyzeAI(fixture('chatgpt.exiftool.txt'));
  assert.equal(ai.verdict, 'AI');
  assert.equal(ai.confidence, 'HIGH');
  assert.equal(ai.generator, 'ChatGPT / OpenAI');
  assert.ok(ai.reasons.includes('IPTC Digital Source Type: trainedAlgorithmicMedia'));
  assert.ok(ai.reasons.includes('Known AI software agent: ChatGPT / OpenAI (Actions Software Agent Name)'));
  assert.ok(ai.reasons.includes('Known AI software agent: OpenAI (Claim Generator Info Name)'));
  assert.equal(new Set(ai.reasons).size, ai.reasons.length, 'reasons must be unique');
});

test('analyzeAI: Pixel 10 capture claim is a REAL candidate, and c2pa.created alone is not AI evidence', () => {
  const ai = analyzeAI(fixture('pixel10.exiftool.txt'));
  assert.equal(ai.verdict, 'REAL');
  assert.equal(ai.isAI, false);
  assert.equal(ai.matches.length, 0);
});

test('analyzeAI: stripped metadata is UNKNOWN and flagged as stripped', () => {
  const ai = analyzeAI(fixture('stripped.exiftool.txt'));
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.metadataStripped, true);
  assert.match(ai.reasons[0], /^Only \d content metadata tag\(s\) found/);
});

test('analyzeAI: camera photo without C2PA is UNKNOWN, not stripped', () => {
  const ai = analyzeAI(fixture('canon-no-c2pa.exiftool.txt'));
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.metadataStripped, false);
  assert.deepEqual(ai.reasons, []);
});

test('analyzeAI: unsigned XMP digitalCapture label is not trusted for REAL', () => {
  const text = [
    '---- XMP-iptcExt ----',
    'Digital Source Type             : http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture',
  ].join('\n');
  assert.equal(analyzeAI(text).verdict, 'UNKNOWN');
});

test('analyzeAI: AI evidence wins over a capture claim (camera photo later AI-edited)', () => {
  const text = [
    '---- CBOR ----',
    'Actions Action                  : c2pa.created',
    'Actions Digital Source Type     : http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture',
    'Actions Action                  : c2pa.edited',
    'Actions Digital Source Type     : http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia',
  ].join('\n');
  assert.equal(analyzeAI(text).verdict, 'AI');
});

test('analyzeAI: C2PA without any AI or capture claim is informational only', () => {
  const text = ['---- CBOR ----', 'Actions Action                  : c2pa.opened, c2pa.color_adjustments'].join('\n');
  const ai = analyzeAI(text);
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.isAI, false);
  assert.ok(ai.reasons.includes('C2PA provenance present but it makes no AI or camera-capture claim'));
});

test('analyzeAI: empty input is UNKNOWN and stripped', () => {
  const ai = analyzeAI('');
  assert.equal(ai.verdict, 'UNKNOWN');
  assert.equal(ai.metadataStripped, true);
});

test('findRemoteManifestUrl: returns the Firefly provenance URL when nothing is embedded', () => {
  assert.equal(
    findRemoteManifestUrl(fixture('firefly-local.exiftool.txt')),
    'https://cai-manifests.adobe.com/manifests/urn-c2pa-97558e48-f32c-4ba2-9807-fca59dcdb308-adobe',
  );
});

test('findRemoteManifestUrl: null when C2PA is embedded or no URL exists', () => {
  const embedded = `${fixture('pixel10.exiftool.txt')}\n---- XMP-dcterms ----\nProvenance                      : https://x.test/m\n`;
  assert.equal(findRemoteManifestUrl(embedded), null);
  assert.equal(findRemoteManifestUrl(fixture('canon-no-c2pa.exiftool.txt')), null);
  assert.equal(findRemoteManifestUrl('---- XMP-dcterms ----\nProvenance                      : not-a-url\n'), null);
});
