import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOAD, createFileStore } from '../src/store.js';
import { STATE_MAX_BYTES } from '../src/constants.js';
import { testClock } from './kit/clock.mjs';
import { START, connected, makeApp } from './helpers/app.js';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'sg-weather-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const failing = (code) => ({
  ...fsp,
  stat: async () => {
    throw Object.assign(new Error(code), { code });
  },
});

test('a missing file is a first start; writes are atomic and readable again', async (t) => {
  const dir = await tempDir(t);
  const store = createFileStore(dir);
  assert.equal((await store.load()).status, LOAD.MISSING);
  assert.equal(await store.save({ v: 1, a: 1 }), true);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')), { v: 1, a: 1 });
  const again = createFileStore(dir);
  assert.deepEqual(await again.load(), { status: LOAD.OK, value: { v: 1, a: 1 } });
});

for (const code of ['EACCES', 'EIO']) {
  test(`${code} on read: unreadable, never written over`, async (t) => {
    const dir = await tempDir(t);
    await writeFile(join(dir, 'state.json'), '{"v":1,"keep":true}');
    const warnings = [];
    const store = createFileStore(dir, {
      fs: failing(code),
      logger: { warn: (w) => warnings.push(w) },
    });
    const result = await store.load();
    assert.equal(result.status, LOAD.UNREADABLE);
    assert.equal(await store.save({ v: 1, keep: false }), false);
    assert.equal(await readFile(join(dir, 'state.json'), 'utf8'), '{"v":1,"keep":true}');
    assert.match(warnings[0], new RegExp(code));
  });
}

test('EISDIR: a directory in place of the file is unreadable', async (t) => {
  const dir = await tempDir(t);
  await mkdir(join(dir, 'state.json'));
  const store = createFileStore(dir);
  assert.equal((await store.load()).status, LOAD.UNREADABLE);
  assert.equal(await store.save({ v: 1 }), false);
});

test('truncated JSON or more than 1 MB: a first start, replaced by the next save', async (t) => {
  const dir = await tempDir(t);
  const path = join(dir, 'state.json');
  await writeFile(path, '{"v":1,"sources":{"temp');
  const store = createFileStore(dir);
  assert.equal((await store.load()).status, LOAD.CORRUPT);
  assert.equal(await store.save({ v: 1 }), true);
  await writeFile(path, `{"v":1,"x":"${'a'.repeat(STATE_MAX_BYTES)}"}`);
  assert.equal((await createFileStore(dir).load()).status, LOAD.CORRUPT);
});

test('a read that hangs gives up after 5 s (one read at a time)', async () => {
  const clock = testClock();
  let reads = 0;
  const hanging = { ...fsp, stat: () => ((reads += 1), new Promise(() => {})) };
  const store = createFileStore('/nowhere', { fs: hanging, timers: clock.timers });
  const a = store.load();
  const b = store.load();
  assert.equal(reads, 1);
  await clock.advance(5000);
  assert.deepEqual(await a, { status: LOAD.UNREADABLE, code: 'TIMEOUT' });
  assert.equal(await b, await a);
});

test('a write failure is reported, not thrown', async (t) => {
  const dir = await tempDir(t);
  const store = createFileStore(dir, {
    fs: {
      ...fsp,
      writeFile: async () => {
        throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      },
    },
  });
  await store.load();
  assert.equal(await store.save({ v: 1 }), false);
});

test('the app on an unreadable /data: no overwrite, read again every 10 s, merged when back', async (t) => {
  const reads = [];
  let broken = true;
  const saved = {
    v: 1,
    key: { salt: '0123456789abcdef0123456789abcdef', refused: null },
    pause: { until: START + 3600_000, streak: 3 },
    sources: {},
  };
  const writes = [];
  const store = {
    writable: false,
    load: async () => {
      reads.push(Date.now());
      return broken ? { status: LOAD.UNREADABLE, code: 'EIO' } : { status: LOAD.OK, value: saved };
    },
    save: async (v) => {
      if (!broken) {
        writes.push(v);
        return true;
      }
      return false;
    },
    close() {},
  };
  const ctx = makeApp({ store });
  t.after(() => ctx.app.stop());
  await connected(ctx, 30_000);
  // Unreadable: every source waits the floor (no idea when it was last asked).
  assert.equal(ctx.fetchImpl.calls.length, 0);
  assert.ok(reads.length >= 3);
  broken = false;
  await ctx.clock.advance(10_000);
  // The 429 pause of the file is kept: still nothing asked.
  await ctx.clock.advance(10 * 60_000);
  assert.equal(ctx.fetchImpl.calls.length, 0);
  assert.ok(writes.length >= 1);
  assert.ok(writes.at(-1).pause.until >= START + 3590_000);
});
