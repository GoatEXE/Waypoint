import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { Routines, preview } from '../src/routines.js';

const input = { name: 'Digest', instructions: 'Summarize feedback', owner: 'writer', project: 'p1', cron: '0 9 * * 1-5', zone: 'America/Chicago' };
const now = new Date('2026-03-06T13:00:00Z');
const [first, second, third] = preview(input, now).next.map(d => new Date(d));

async function fixture(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wp-routines-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const tasks = [];
  const seats = [{ id: 'writer' }];
  const ctx = {
    config: { dataDir }, store: { getProject: async () => ({ archived: false }) },
    orgSeats: { list: async () => ({ seats }) }, hermes: { inspect: async () => ({ state: { running: true } }) },
    board: {
      list: async () => ({ tasks }),
      create: async args => { const task = { ...args, id: 't_' + tasks.length, status: 'running' }; tasks.push(task); return task; },
    },
  };
  const service = new Routines(ctx);
  const r = await service.save(input, { now });
  return { service, ctx, tasks, seats, r };
}

test('preview uses named zone through daylight saving and rejects invalid schedules', () => {
  assert.deepEqual(preview(input, now).next, ['2026-03-06T15:00:00.000Z', '2026-03-09T14:00:00.000Z', '2026-03-10T14:00:00.000Z']);
  assert.throws(() => preview({ ...input, cron: '99 * * * *' }));
  assert.throws(() => preview({ ...input, zone: 'Not/AZone' }));
});

test('one linked task under concurrent ticks, skip overlaps, preserve deleted history', async t => {
  const { service, tasks, r } = await fixture(t);
  await Promise.all([service.tick(first), service.tick(first)]);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].project, 'p1');
  assert.equal(tasks[0].assignee, 'writer');
  await service.tick(second);
  const data = await service.list();
  assert.equal(data.routines[0].runs[1].taskId, tasks[0].id);
  assert.equal(data.routines[0].runs[0].status, 'skipped');
  assert.equal(data.alerts.length, 0);
  tasks[0].status = 'done';
  await service.tick(third);
  assert.equal(tasks.length, 2);
  await service.action(r.id, 'delete');
  tasks[1].status = 'archived';
  await service.tick(third);
  assert.deepEqual((await service.list()).routines[0].runs.map(r => r.status), ['cancelled', 'skipped', 'completed']);
});

test('restart skips downtime, archive and pause do not replay, proposals require approval', async t => {
  const { service, tasks, ctx, r } = await fixture(t);
  const resumed = new Routines(ctx);
  await resumed.tick(second, true);
  assert.equal((await resumed.list()).routines[0].next, third.toISOString());
  await resumed.action(r.id, 'pause');
  await resumed.tick(third);
  await resumed.action(r.id, 'resume', now);
  await resumed.pauseProject('p1');
  const proposal = await service.save({ ...input, owner: 'ceo' }, { proposal: true, now });
  await service.tick(first);
  assert.equal(tasks.length, 0);
  await service.action(proposal.id, 'resume', now);
  await service.tick(first);
  assert.equal(tasks[0].assignee, 'default');
  ctx.config.dryRun = true;
  assert.throws(() => service.save(input), /dry run/);
  await service.tick(second);
  assert.equal(tasks.length, 1);
});

test('temporary unavailability skips silently, failures and removal reach Inbox', async t => {
  const { service, seats, ctx } = await fixture(t);
  seats[0].available = false;
  await service.tick(first);
  assert.equal((await service.list()).alerts.length, 0);
  seats[0].available = true;
  ctx.board.create = async () => { throw Error('Missing report'); };
  await service.tick(second);
  seats.pop();
  await service.tick(third);
  const data = await service.list();
  assert.equal(data.alerts.length, 2);
  assert.equal(data.routines[0].paused, true);
  assert.equal(data.routines[0].runs[0].reason, 'Missing report');
  await service.action(data.alerts[0].id, 'dismiss');
  assert.equal((await service.list()).alerts.length, 1);
});
