import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Pods, mapLimit, rosterSkill } from '../src/pods.js';
import { APPLY_SCRIPT, LEARNING_SCRIPT, SNAPSHOT_SCRIPT } from '../src/podLearning.js';
import { fakeHermes } from './fakeHermes.js';

test('pod task reads run a few at a time and keep their order', async () => {
  let active = 0;
  let peak = 0;
  const results = await mapLimit([30, 10, 20, 5, 15, 1], 4, async (ms, index) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active -= 1;
    return index;
  });
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5]);
  assert.equal(peak, 4);
  assert.deepEqual(await mapLimit([], 4, async () => 1), []);
});

test('a pod is a board plus seat clones with a roster; closing it reviews learning before the clones go', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waypoint-pods-'));
  const calls = [];
  const learned = { seat: 'web-builder', from: 'builder', kind: 'memory', path: 'MEMORY.md', change: 'added', text: 'The user wants test steps in every handoff.' };
  const hermes = fakeHermes({
    runner: async (_command, args) => { calls.push(args); return { code: 0, stdout: args.includes('get') ? '- waypoint-seat\n' : '' }; },
    execPython: async (script, input) => {
      const body = JSON.parse(input);
      if (script === SNAPSHOT_SCRIPT) return { stdout: JSON.stringify(Object.fromEntries(body.seats.map((seat) => [seat, { 'pr-checklist': 'base' }]))) };
      if (script === LEARNING_SCRIPT) { calls.push(['learning', ...body.seats.map((seat) => `${seat.id}:${seat.baseline ? 'baseline' : 'none'}`)]); return { stdout: JSON.stringify({ items: [learned] }) }; }
      if (script === APPLY_SCRIPT) { calls.push(['apply', body.from, body.text]); return { stdout: '{"ok":true}' }; }
      calls.push(['roster', ...body.seats]);
      return { stdout: '{"ok":true}' };
    },
  });
  const orgSeats = { list: async () => ({ seats: [{ id: 'builder', description: 'Builds' }, { id: 'reviewer', description: 'Reviews' }] }) };
  const pods = new Pods({ config: { dataDir, dryRun: false }, hermes, board: {}, orgSeats });

  await assert.rejects(pods.create({ name: 'Web Squad', seats: ['builder'] }), /pod name/);
  await assert.rejects(pods.create({ name: 'web', seats: ['designer'] }), /existing organization seats/);
  assert.equal(calls.length, 0, 'bad input runs nothing');

  const pod = await pods.create({ name: 'web', purpose: 'Ship the landing page', seats: ['builder', 'reviewer'] });
  assert.deepEqual(pod.seats.map((seat) => [seat.id, seat.from]), [['web-builder', 'builder'], ['web-reviewer', 'reviewer']]);
  assert.deepEqual(calls[0].slice(0, 4), ['kanban', 'boards', 'create', 'pod-web']);
  assert.ok(calls.some((call) => call.join(' ') === 'profile create web-builder --no-alias --clone-from builder'));
  assert.ok(calls.some((call) => call.join(' ') === 'roster web-builder web-reviewer'));
  assert.ok(calls.some((call) => call.join(' ') === '-p web-reviewer config set skills.auto_load ["waypoint-seat","waypoint-pod"]'));
  assert.match(rosterSkill(pod), /- web-reviewer: Reviews \(cloned from reviewer\)/);
  assert.deepEqual([...await pods.seatIds()], ['web-builder', 'web-reviewer'], 'pod clones stay out of the org seat list');
  await assert.rejects(pods.create({ name: 'web', seats: ['builder'] }), /already exists/);

  const closed = await pods.close('web');
  assert.ok(calls.some((call) => call.join(' ') === 'kanban boards rm pod-web'));
  assert.ok(calls.some((call) => call.join(' ') === 'learning web-builder:baseline web-reviewer:baseline'), 'learning is measured against the clone-time baseline');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.learning.items[0].decision, null);
  assert.equal(calls.some((call) => call[0] === 'profile' && call[1] === 'delete'), false, 'clones stay while learning is undecided');

  const settled = await pods.decide('web', closed.learning.items[0].id, { decision: 'apply' });
  assert.deepEqual(calls.find((call) => call[0] === 'apply'), ['apply', 'builder', learned.text]);
  assert.equal(settled.seatsRemoved, true);
  assert.deepEqual(calls.filter((call) => call[1] === 'delete').map((call) => call.at(-1)), ['web-builder', 'web-reviewer']);
  await assert.rejects(pods.decide('web', closed.learning.items[0].id, { decision: 'drop' }), /already decided/);
});

async function leadPods() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waypoint-pod-lead-'));
  const rosters = [];
  const hermes = fakeHermes({
    runner: async (_command, args) => ({ code: 0, stdout: args.includes('get') ? '- waypoint-seat\n' : '' }),
    execPython: async (script, input) => {
      const body = JSON.parse(input);
      if (script === SNAPSHOT_SCRIPT) return { stdout: '{}' };
      if (body.skill) rosters.push(body.skill);
      return { stdout: '{"ok":true}' };
    },
  });
  const orgSeats = { list: async () => ({ seats: [{ id: 'builder', description: 'Builds' }, { id: 'reviewer', description: 'Reviews' }, { id: 'writer', description: 'Writes' }] }) };
  return { pods: new Pods({ config: { dataDir, dryRun: false }, hermes, board: {}, orgSeats }), rosters };
}

test('a multi-seat pod has a lead: the one named, or else the first seat', async () => {
  const { pods, rosters } = await leadPods();
  assert.equal((await pods.create({ name: 'solo', seats: ['builder'] })).lead, null);
  assert.doesNotMatch(rosters.at(-1), /leads this pod/);
  assert.equal((await pods.create({ name: 'web', seats: ['builder', 'reviewer'] })).lead, 'web-builder');
  assert.match(rosters.at(-1), /- web-builder \(lead\): Builds/);
  assert.match(rosters.at(-1), /web-builder leads this pod and owns its result/);
  assert.equal((await pods.create({ name: 'docs', seats: ['builder', 'writer'], lead: 'writer' })).lead, 'docs-writer');
  assert.equal((await pods.create({ name: 'ops', seats: ['builder', 'writer'], lead: 'ops-writer' })).lead, 'ops-writer');
  await assert.rejects(pods.create({ name: 'qa', seats: ['builder', 'writer'], lead: 'reviewer' }), /lead must be one of/);
});

test('the lead can be changed or cleared, and the roster follows', async () => {
  const { pods, rosters } = await leadPods();
  await pods.create({ name: 'web', seats: ['builder', 'reviewer'] });
  const changed = await pods.setLead('web', { lead: 'reviewer' });
  assert.equal(changed.lead, 'web-reviewer');
  assert.match(rosters.at(-1), /- web-reviewer \(lead\)/);
  assert.equal((await pods.get('web')).lead, 'web-reviewer');
  const before = rosters.length;
  await pods.setLead('web', { lead: 'web-reviewer' });
  assert.equal(rosters.length, before, 'an unchanged lead rewrites nothing');
  assert.equal((await pods.setLead('web', { lead: null })).lead, null);
  assert.doesNotMatch(rosters.at(-1), /leads this pod/);
  await assert.rejects(pods.setLead('web', { lead: 'writer' }), /lead must be one of/);
  await assert.rejects(pods.setLead('web', { lead: 'x', extra: 1 }), /body must be/);
});

test('a pod saved before leads existed reads as having none', () => {
  const pod = { name: 'old', slug: 'pod-old', purpose: '', seats: [{ id: 'old-a', from: 'a', description: 'A' }, { id: 'old-b', from: 'b', description: 'B' }] };
  assert.doesNotMatch(rosterSkill(pod), /lead/);
  assert.doesNotMatch(rosterSkill({ ...pod, lead: 'old-gone' }), /leads this pod/);
});
