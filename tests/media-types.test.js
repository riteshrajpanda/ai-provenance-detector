// extension/media-types.js: what kind of preview a file gets and which extension a downloaded blob needs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mediaKind, extensionForMime } = require('../extension/media-types');

test('mediaKind: the MIME type decides, whatever the file name says', () => {
  assert.equal(mediaKind('audio/mpeg', 'clip.mp3'), 'audio');
  assert.equal(mediaKind('video/mp4', 'clip.mp4'), 'video');
  assert.equal(mediaKind('image/png', 'photo.png'), 'image');
  assert.equal(mediaKind('audio/wav', 'misnamed.jpg'), 'audio');
  assert.equal(mediaKind('AUDIO/MPEG'), 'audio');
});

test('mediaKind: an empty MIME type (some browsers do this for .m4a/.wav) falls back to the extension', () => {
  assert.equal(mediaKind('', 'voice.M4A'), 'audio');
  assert.equal(mediaKind('', 'take.wav'), 'audio');
  assert.equal(mediaKind('', 'clip.mov'), 'video');
  assert.equal(mediaKind(undefined, 'song.mp3'), 'audio');
});

test('mediaKind: unknown types and names default to image (the original behaviour)', () => {
  assert.equal(mediaKind('', 'photo.heic'), 'image');
  assert.equal(mediaKind('application/octet-stream', 'noextension'), 'image');
  assert.equal(mediaKind(''), 'image');
});

test('extensionForMime: audio and video types map to the extension c2patool needs', () => {
  assert.equal(extensionForMime('audio/mpeg'), 'mp3');
  assert.equal(extensionForMime('audio/x-wav'), 'wav');
  assert.equal(extensionForMime('audio/mp4'), 'm4a');
  assert.equal(extensionForMime('video/quicktime'), 'mov');
});

test('extensionForMime: images keep the subtype, SVG loses its +xml suffix', () => {
  assert.equal(extensionForMime('image/png'), 'png');
  assert.equal(extensionForMime('image/jpeg'), 'jpeg');
  assert.equal(extensionForMime('image/svg+xml'), 'svg');
});

test('extensionForMime: unknown or missing types give null instead of a made-up extension', () => {
  assert.equal(extensionForMime('audio/ogg'), null);
  assert.equal(extensionForMime(''), null);
  assert.equal(extensionForMime(undefined), null);
});
