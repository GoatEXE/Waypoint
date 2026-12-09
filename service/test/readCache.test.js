import test from 'node:test';
import assert from 'node:assert/strict';
import { ReadCache, cacheableRead } from '../src/readCache.js';

function clock(start = 1000) {
  const c = { t: start, now: () => c.t };
  return c;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('only slow reads are cached, and a fresh auth check never is', () => {
  const url = (p) => new URL(p, 'http://waypoint.local');
  assert.equal(cacheableRead('GET', url('/tasks')), true);
  assert.equal(cacheableRead('GET', url('/org/seats/dev')), true);
  assert.equal(cacheableRead('GET', url('/hermes/status')), true);
  assert.equal(cacheableRead('GET', url('/hermes/status?nativeAuth=fresh')), false);
  assert.equal(cacheableRead('GET', url('/hermes/ceo/conversation')), false);
  assert.equal(cacheableRead('GET', url('/tasks/SUN-1')), false);
  assert.equal(cacheableRead('POST', url('/tasks')), false);
});

test('the first read waits, later reads answer from cache and refresh in the background', async () => {
  const c = clock();
  const reads = new ReadCache({ freshMs: 2000, now: c.now });
  let calls = 0;
  const load = async () => { calls += 1; return { n: calls }; };
  assert.deepEqual(await reads.get('/tasks', load), { n: 1 });
  assert.deepEqual(await reads.get('/tasks', load), { n: 1 });
  assert.equal(calls, 1, 'a fresh value is reused without loading');
  c.t += 2500;
  assert.deepEqual(await reads.get('/tasks', load), { n: 1 }, 'a stale value is returned at once');
  await tick();
  assert.equal(calls, 2, 'and refreshed in the background');
  assert.deepEqual(await reads.get('/tasks', load), { n: 2 });
});

test('concurrent first reads share one load', async () => {
  const reads = new ReadCache();
  const gate = deferred();
  let calls = 0;
  const load = () => { calls += 1; return gate.promise; };
  const both = Promise.all([reads.get('/org/seats', load), reads.get('/org/seats', load)]);
  gate.resolve({ seats: [] });
  assert.deepEqual(await both, [{ seats: [] }, { seats: [] }]);
  assert.equal(calls, 1);
});

test('clearing drops cached values and ignores refreshes that started before it', async () => {
  const c = clock();
  const reads = new ReadCache({ freshMs: 1000, now: c.now });
  await reads.get('/tasks', async () => 'old');
  c.t += 1500;
  const slow = deferred();
  assert.equal(await reads.get('/tasks', () => slow.promise), 'old');
  reads.clear();
  slow.resolve('stale-from-before-write');
  await tick();
  assert.equal(await reads.get('/tasks', async () => 'after-write'), 'after-write');
});

test('a failed first read is not cached, and a failed refresh keeps the last value', async () => {
  const c = clock();
  const reads = new ReadCache({ freshMs: 1000, now: c.now });
  await assert.rejects(reads.get('/user/memory', async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await reads.get('/user/memory', async () => 'ok'), 'ok');
  c.t += 1500;
  assert.equal(await reads.get('/user/memory', async () => { throw new Error('later'); }), 'ok');
  await tick();
  assert.equal(await reads.get('/user/memory', async () => 'next'), 'ok');
});

test('warming refreshes recently used reads and forgets idle ones', async () => {
  const c = clock();
  const reads = new ReadCache({ freshMs: 1000, activeMs: 60000, now: c.now });
  let n = 0;
  await reads.get('/tasks', async () => { n += 1; return n; });
  await reads.get('/pods', async () => 'pods');
  c.t += 2000;
  await reads.warm();
  assert.equal(n, 2, 'a stale, recently used read is refreshed');
  assert.equal(await reads.get('/tasks', async () => 99), 2);
  c.t += 61000;
  await reads.warm();
  assert.equal(reads.entries.size, 0, 'reads nobody asked for in a while are dropped');
});
