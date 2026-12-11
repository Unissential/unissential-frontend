const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('image backups require quiescence and restore only intact archives to an empty directory', {
  skip: process.platform !== 'win32',
}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unissential-day030-images-'));
  const source = path.join(root, 'source');
  const restored = path.join(root, 'restored');
  const archive = path.join(root, 'images.zip');
  const script = path.join(__dirname, '..', 'scripts', 'day030-images.ps1');
  const invoke = (...args) => spawnSync('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args,
  ], { encoding: 'utf8' });
  try {
    fs.mkdirSync(source);
    fs.mkdirSync(restored);
    fs.writeFileSync(path.join(source, 'synthetic.webp'), 'synthetic image');
    let result = invoke('-Action', 'Backup', '-Directory', source, '-Archive', archive);
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(archive), false);
    result = invoke('-Action', 'Backup', '-Directory', source, '-Archive', archive, '-WritesStopped');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(`${archive}.sha256`), true);
    result = invoke('-Action', 'Restore', '-Directory', restored, '-Archive', archive);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(restored, 'synthetic.webp'), 'utf8'), 'synthetic image');
    result = invoke('-Action', 'Restore', '-Directory', restored, '-Archive', archive);
    assert.notEqual(result.status, 0);
    fs.unlinkSync(path.join(restored, 'synthetic.webp'));
    fs.appendFileSync(archive, 'tampered');
    result = invoke('-Action', 'Restore', '-Directory', restored, '-Archive', archive);
    assert.notEqual(result.status, 0);
    assert.deepEqual(fs.readdirSync(restored), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
