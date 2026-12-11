import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Board, chairPrompt, isPass, openingPrompt, responsePrompt, transcript } from '../src/board.js';
import { OrgSeats } from '../src/orgSeats.js';
import { loadConfig } from '../src/config.js';
import { fakeHermes } from './fakeHermes.js';

class FakeChild extends EventEmitter {
  constructor() {
    super();
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.input = '';
    this.stdin = new Writable({ write: (chunk, _e, cb) => { this.input += String(chunk); cb(); } });
  }
  kill() {}
}

const reply = (text) => `${JSON.stringify({ type: 'result', session_id: 's1', text })}\n`;

async function setup({ seats = ['cto', 'cfo'], replies = {}, ready = async () => {} } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waypoint-board-'));
  const config = loadConfig({ HERMES_PYTHON: 'python', DATA_DIR: dataDir }, dataDir);
  const spawns = [];
  const hermes = fakeHermes({
    assertCeoTurnReady: ready,
    spawner: (command, args) => {
      const child = new FakeChild();
      const speaker = args[0] === '-p' ? args[1] : 'ceo';
      const turn = spawns.filter((spawn) => spawn.speaker === speaker).length + 1;
      spawns.push({ command, args, child, speaker });
      setImmediate(() => {
        const text = replies[`${speaker}${turn}`];
        if (text === null) { child.emit('close', 1); return; }
        child.stdout.emit('data', reply(text ?? `${speaker} says ${turn}`));
        child.emit('close', 0);
      });
      return child;
    },
  });
  const orgSeats = { list: async () => ({ seats: seats.map((id) => ({ id })) }) };
  const board = new Board({ config, hermes, orgSeats, organization: { get: async () => ({ name: 'Acme' }) } });
  return { board, spawns, dataDir };
}

test('a pass is a bare PASS, in any case or light formatting', () => {
  assert.ok(isPass('PASS'));
  assert.ok(isPass(' **pass.** '));
  assert.ok(!isPass('I pass on the budget, but the timeline worries me.'));
});

test('members are kept in order and only while their seat exists', async () => {
  const { board } = await setup({ seats: ['cto'] });
  await board.setMember('cto', true);
  await board.setMember('cfo', true);
  assert.deepEqual(await board.memberIds(), ['cto', 'cfo']);
  assert.deepEqual(await board.members(), ['cto']);
  await board.setMember('cto', false);
  assert.deepEqual(await board.memberIds(), ['cfo']);
  await assert.rejects(board.setMember('Bad Seat', true), /seat id/);
  await assert.rejects(board.setMember('cto', 'yes'), /true or false/);
});

test('a meeting needs a topic, members, and no other meeting running', async () => {
  const { board } = await setup();
  await assert.rejects(board.convene({ topic: '  ' }), /topic/);
  await assert.rejects(board.convene({ topic: 'x', extra: 1 }), /topic/);
  await assert.rejects(board.convene({ topic: 'Should we hire?' }), /no members/);
  await board.setMember('cto', true);
  await board.convene({ topic: 'Should we hire?' });
  await assert.rejects(board.convene({ topic: 'Another' }), /already meeting/);
  await board.running;
});

test('a meeting is not started when the CEO is not ready', async () => {
  const { board } = await setup({ ready: async () => { throw new Error('The CEO is stopped.'); } });
  await board.setMember('cto', true);
  await assert.rejects(board.convene({ topic: 'Hello' }), /stopped/);
  assert.equal(board.current, null);
  assert.deepEqual((await board.describe()).meetings, []);
});

test('each member speaks, may respond once, and the CEO answers last', async () => {
  const { board, spawns } = await setup({ replies: { cfo2: 'PASS', ceo1: 'Decision: hire one engineer. Created ACME-7.' } });
  await board.setMember('cto', true);
  await board.setMember('cfo', true);
  const started = await board.convene({ topic: 'Should we hire an engineer?' });
  assert.equal(started.status, 'running');
  await board.running;
  assert.deepEqual(spawns.map((spawn) => spawn.speaker), ['cto', 'cfo', 'cto', 'cfo', 'ceo']);
  assert.deepEqual(spawns[0].args.slice(0, 3), ['-p', 'cto', 'chat']);
  assert.ok(spawns[0].args.includes(`waypoint-board-${started.id}-cto`));
  assert.match(spawns[0].child.input, /member of the board of Acme/);
  assert.match(spawns[1].child.input, /cto:\ncto says 1/);
  assert.match(spawns[2].child.input, /cfo:\ncfo says 1/);
  assert.doesNotMatch(spawns[2].child.input, /cto says 1/);
  assert.ok(spawns[4].args.includes('waypoint-ceo-bridge'));
  assert.ok(spawns[4].args.includes(`waypoint-ceo-board-${started.id}`));
  assert.match(spawns[4].child.input, /cto \(response\):\ncto says 2/);
  assert.doesNotMatch(spawns[4].child.input, /PASS/);
  const meeting = await board.meeting(started.id);
  assert.equal(meeting.status, 'done');
  assert.equal(meeting.live, null);
  assert.deepEqual(meeting.messages.map((m) => [m.role, m.seat || '', m.round || 0, Boolean(m.pass)]), [
    ['user', '', 0, false], ['seat', 'cto', 1, false], ['seat', 'cfo', 1, false], ['seat', 'cto', 2, false], ['seat', 'cfo', 2, true], ['ceo', '', 0, false],
  ]);
  const listed = await board.describe();
  assert.equal(listed.current, null);
  assert.equal(listed.meetings[0].outcome, 'Decision: hire one engineer. Created ACME-7.');
  assert.deepEqual(listed.members, ['cto', 'cfo']);
});

test('a member who fails to answer is noted and the meeting goes on', async () => {
  const { board } = await setup({ replies: { cto1: null } });
  await board.setMember('cto', true);
  await board.setMember('cfo', true);
  const { id } = await board.convene({ topic: 'Plan Q3' });
  await board.running;
  const meeting = await board.meeting(id);
  assert.equal(meeting.status, 'done');
  assert.equal(meeting.messages[1].failed, true);
  assert.equal(meeting.messages.at(-1).role, 'ceo');
});

test('the meeting fails when the CEO cannot answer', async () => {
  const { board } = await setup({ replies: { ceo1: null } });
  await board.setMember('cto', true);
  const { id } = await board.convene({ topic: 'Plan Q3' });
  await board.running;
  const meeting = await board.meeting(id);
  assert.equal(meeting.status, 'failed');
  assert.match(meeting.error, /outcome is unknown/);
});

test('a meeting left running by a restart reads as interrupted', async () => {
  const { board, dataDir } = await setup();
  const id = 'm_0123456789ab';
  await fs.mkdir(path.join(dataDir, 'board', 'meetings'), { recursive: true });
  await fs.writeFile(path.join(dataDir, 'board', 'meetings', `${id}.json`), JSON.stringify({ id, topic: 'x', startedBy: 'user', members: ['cto'], status: 'running', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', messages: [] }));
  assert.equal((await board.meeting(id)).status, 'interrupted');
  await assert.rejects(board.meeting('../members'), /not found/);
});

test('prompts tell members to discuss and the chair to decide and create work', () => {
  const meeting = { members: ['cto', 'cfo'], messages: [{ role: 'user', text: 'Launch in May?' }, { role: 'seat', seat: 'cto', round: 1, text: 'Too soon.' }, { role: 'seat', seat: 'cfo', round: 1, text: 'Fine by me.' }] };
  assert.match(openingPrompt('cfo', meeting, 'Acme'), /The other members are cto\./);
  assert.match(openingPrompt('cfo', meeting, 'Acme'), /Do not create tasks/);
  assert.match(responsePrompt('cto', meeting), /cfo:\nFine by me\./);
  assert.doesNotMatch(responsePrompt('cto', meeting), /Too soon/);
  assert.match(chairPrompt(meeting), /create_project/);
  assert.equal(transcript(meeting.messages.slice(0, 2)), 'User (proposal):\nLaunch in May?\n\ncto:\nToo soon.');
});

test('seats report and accept board membership through their settings', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'waypoint-board-seats-'));
  const config = loadConfig({ HERMES_PYTHON: 'python', DATA_DIR: dataDir }, dataDir);
  const hermes = fakeHermes({
    runner: async (command, args, options) => {
      if (args.join(' ').includes('seats.append')) return { code: 0, stdout: JSON.stringify({ seats: [{ id: 'cto', description: 'Tech', model: 'm', provider: 'p', autoLoad: ['waypoint-seat'] }] }), stderr: '' };
      return { code: 0, stdout: JSON.stringify({ ok: true, soul: '', memory: '', user: '', model: { provider: '', default: '' } }), stderr: '' };
    },
  });
  const seats = new OrgSeats({ config, hermes });
  seats.board = new Board({ config, hermes, orgSeats: seats });
  assert.equal((await seats.list()).seats[0].board, false);
  const updated = await seats.updateProfile('cto', { board: true });
  assert.equal(updated.board, true);
  assert.deepEqual(await seats.board.members(), ['cto']);
  await assert.rejects(seats.updateProfile('cto', { board: 'yes' }), /true or false/);
  await assert.rejects(seats.updateProfile('ghost', { board: true }), /not found/);
});
