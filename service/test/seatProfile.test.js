import test from 'node:test';
import assert from 'node:assert/strict';
import { OrgSeats, SEAT_SKILL } from '../src/orgSeats.js';
import { fakeHermes } from './fakeHermes.js';

function seats() {
  const calls = [];
  const writes = [];
  const hermes = fakeHermes({
    runner: async (command, args) => { calls.push([command, ...args]); return { code: 0, stdout: '', stderr: '' }; },
    execPython: async (script, input) => {
      const p = JSON.parse(input);
      if (p.files) { writes.push(p.write); return { stdout: JSON.stringify({ ok: true, soul: p.write.soul ?? 'soul', memory: '', user: 'u', model: { provider: 'anthropic', default: 'claude-opus-5-5' } }) }; }
      return { stdout: JSON.stringify({ seats: [{ id: 'dev', description: 'Builds things', autoLoad: ['waypoint-seat'] }] }) };
    },
  });
  return { orgSeats: new OrgSeats({ config: {}, hermes }), calls, writes };
}

test('a seat profile reads its description, files, and model', async () => {
  const { orgSeats } = seats();
  assert.deepEqual(await orgSeats.profile('dev'), { id: 'dev', description: 'Builds things', board: false, soul: 'soul', memory: '', user: 'u', agents: '', limits: { soul: 20000, agents: 20000, memory: 2200, user: 1375 }, model: { provider: 'anthropic', default: 'claude-opus-5-5' } });
});

test('seat edits write files, describe the profile, and set the model', async () => {
  const { orgSeats, calls, writes } = seats();
  await orgSeats.updateProfile('dev', { soul: 'Be brief.', description: 'Ships code', model: { provider: 'openai-codex', default: 'gpt-6-sol' } });
  assert.deepEqual(writes.find((w) => Object.keys(w).length), { soul: 'Be brief.' });
  const joined = calls.map((c) => c.join(' '));
  assert.ok(joined.includes('hermes profile describe dev --text Ships code'));
  assert.ok(joined.includes('hermes -p dev config set model.provider openai-codex'));
  assert.ok(joined.includes('hermes -p dev config set model.api_mode codex_responses'));
  await assert.rejects(orgSeats.updateProfile('dev', { model: { provider: 'other', default: 'x' } }), /not supported/);
  await assert.rejects(orgSeats.updateProfile('dev', { secrets: 'x' }), /unsupported/);
  await assert.rejects(orgSeats.updateProfile('Bad', { soul: 'x' }), /seat id/);
});

test('agent instructions accept AGENTS.md and enforce the per-file ceiling by Unicode character', async () => {
  const { orgSeats, writes } = seats();
  const agents = '🌐'.repeat(20000);
  await orgSeats.updateProfile('dev', { agents });
  assert.equal(writes[0].agents, agents);
  await assert.rejects(orgSeats.updateProfile('dev', { agents: agents + 'x' }), /20000/);
  await assert.rejects(orgSeats.updateProfile('dev', { limits: {} }), /unsupported/);
  await assert.rejects(orgSeats.updateProfile('ceo', { agents: 'x' }), /CEO settings/);
});

test('seat skill keeps follow-ups to a seat whose role fits', () => {
  assert.match(SEAT_SKILL, /assign the seat whose role fits it \("hermes profile list" shows the seats and their roles\)/);
  assert.match(SEAT_SKILL, /Never assign work outside a seat's role\./);
  assert.match(SEAT_SKILL, /If no seat fits, do not create the follow-up or hand in yet: use kanban_block with a question/);
});

test('seat lists share one Hermes read until a seat changes', async () => {
  let reads = 0;
  const hermes = fakeHermes({
    runner: async () => ({ code: 0, stdout: '', stderr: '' }),
    execPython: async (script, input) => {
      const p = JSON.parse(input);
      if (p.files) return { stdout: JSON.stringify({ ok: true, soul: '', memory: '', user: '', model: {} }) };
      reads += 1;
      return { stdout: JSON.stringify({ seats: [{ id: 'dev', description: 'Builds things', autoLoad: ['waypoint-seat'] }] }) };
    },
  });
  const orgSeats = new OrgSeats({ config: {}, hermes });
  await Promise.all([orgSeats.list(), orgSeats.list(), orgSeats.list()]);
  assert.equal(reads, 1);
  await orgSeats.updateProfile('dev', { description: 'Ships code' });
  assert.equal(reads, 2, 'an edit reads the seats again');
});
