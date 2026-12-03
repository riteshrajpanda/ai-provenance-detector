// External tool resolution (EXIFTOOL_CMD / C2PATOOL_CMD → tools/ → PATH).
// Config is read at module load, so each case runs in a fresh Node process.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

function resolvedExiftool(env) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.EXIFTOOL_CMD;
  return execFileSync(process.execPath, ['-e', "process.stdout.write(require('./ai-detect').EXIFTOOL_CMD)"], {
    cwd: ROOT,
    env: { ...cleanEnv, ...env },
    encoding: 'utf8',
  });
}

test('EXIFTOOL_CMD env var overrides everything', () => {
  assert.equal(resolvedExiftool({ EXIFTOOL_CMD: 'C:\\custom\\exiftool.exe' }), 'C:\\custom\\exiftool.exe');
});

test('without the env var, the tools/ copy is used if present, else the bare name on PATH', () => {
  const bundled = path.join(ROOT, 'tools', exe('exiftool'));
  const expected = fs.existsSync(bundled) ? bundled : exe('exiftool');
  assert.equal(resolvedExiftool({}), expected);
});

test('an empty env var counts as unset', () => {
  const bundled = path.join(ROOT, 'tools', exe('exiftool'));
  const expected = fs.existsSync(bundled) ? bundled : exe('exiftool');
  assert.equal(resolvedExiftool({ EXIFTOOL_CMD: '' }), expected);
});
