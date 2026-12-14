import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../www/app/store.mjs';
import { createHistory } from '../www/src/history.mjs';

// In-memory stand-in for the Capacitor Filesystem plugin: same calls, same errors for missing files.
// failAt: name of a call that throws once, to simulate the app being killed or the disk filling up at that point.
function fakeFs(files = {}) {
  const fs = {
    files: { ...files }, calls: [], failAt: null,
    hit(name) { fs.calls.push(name); if (fs.failAt === name) { fs.failAt = null; throw new Error(`${name} failed`); } },
    async readFile({ path }) { fs.hit('readFile'); if (!(path in fs.files)) throw new Error('File does not exist'); return { data: fs.files[path] }; },
    async writeFile({ path, data }) { fs.hit('writeFile'); fs.files[path] = data; return { uri: `file:///${path}` }; },
    async deleteFile({ path }) { fs.hit('deleteFile'); if (!(path in fs.files)) throw new Error('File does not exist'); delete fs.files[path]; },
    async rename({ from, to }) { fs.hit('rename'); if (to in fs.files) throw new Error('Destination exists'); fs.files[to] = fs.files[from]; delete fs.files[from]; },
  };
  return fs;
}
const entry = (id, hr = 70) => ({ id, ts: Date.now(), hr, grade: 'high' });

test('without a filesystem (browser) it is plain localStorage', async () => {
  globalThis.localStorage = { marker: true };
  assert.equal(await openStore(null), globalThis.localStorage);
  delete globalThis.localStorage;
});

test('saves to one file and reads it back after a restart', async () => {
  const fs = fakeFs();
  const store = await openStore(fs);
  createHistory(store).add(entry('a', 64));
  assert.equal(await store.flush(), true);
  assert.deepEqual(Object.keys(fs.files), ['pulse-data.json']);
  const again = createHistory(await openStore(fs));
  assert.equal(again.list()[0].hr, 64);
});

test('several changes in a row are written together, and the last state wins', async () => {
  const fs = fakeFs();
  const store = await openStore(fs), h = createHistory(store);
  h.add(entry('a')); h.add(entry('b')); h.remove('a');
  await store.flush();
  assert.equal(fs.calls.filter((c) => c === 'writeFile').length, 1);
  assert.deepEqual(createHistory(await openStore(fs)).list().map((e) => e.id), ['b']);
});

test('killed after writing the new file but before replacing the old one: the new data is used', async () => {
  const fs = fakeFs();
  const store = await openStore(fs);
  createHistory(store).add(entry('old'));
  await store.flush();
  fs.failAt = 'deleteFile'; // the write of the next save completes, then the app dies
  createHistory(store).add(entry('new'));
  await store.flush();
  assert.deepEqual(createHistory(await openStore(fs)).list().map((e) => e.id), ['new', 'old']);
});

test('killed while writing (a half-written file): the last complete save is used', async () => {
  const fs = fakeFs({ 'pulse-data.json': JSON.stringify({ 'pulse.history.v1': JSON.stringify([entry('kept')]) }), 'pulse-data.json.tmp': '{"pulse.hist' });
  assert.deepEqual(createHistory(await openStore(fs)).list().map((e) => e.id), ['kept']);
});

test('a failed write is reported and retried with the next change', async () => {
  const fs = fakeFs();
  const store = await openStore(fs), h = createHistory(store);
  fs.failAt = 'writeFile';
  h.add(entry('a'));
  assert.equal(await store.flush(), false);
  h.add(entry('b'));
  assert.equal(await store.flush(), true);
  assert.deepEqual(createHistory(await openStore(fs)).list().map((e) => e.id), ['b', 'a']);
});

test('ignores a corrupted or hand-edited file instead of crashing', async () => {
  for (const bad of ['not json', '[1,2]', 'null', JSON.stringify({ 'pulse.history.v1': 42 })]) {
    const store = await openStore(fakeFs({ 'pulse-data.json': bad }));
    assert.deepEqual(createHistory(store).list(), []);
  }
});

test('removeItem deletes the key from the saved file', async () => {
  const fs = fakeFs();
  const store = await openStore(fs);
  store.setItem('k', 'v'); store.removeItem('k');
  await store.flush();
  assert.equal((await openStore(fs)).getItem('k'), null);
});
