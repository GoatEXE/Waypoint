import test from 'node:test';
import assert from 'node:assert/strict';
import type { BoardMessage } from '../src/api.ts';
import { listText, liveLabel, meetingSections, passedMembers, startedByLabel } from '../src/boardModel.ts';
import { parseRoute } from '../src/routes.ts';

const at = '2026-12-10T12:00:00Z';
const messages: BoardMessage[] = [
  { role: 'user', text: 'Launch in May?', at },
  { role: 'seat', seat: 'cto', round: 1, text: 'Too soon.', at },
  { role: 'seat', seat: 'cfo', round: 1, text: 'Fine.', at },
  { role: 'seat', seat: 'cto', round: 2, text: 'Still too soon.', at },
  { role: 'seat', seat: 'cfo', round: 2, text: 'PASS', at, pass: true },
  { role: 'ceo', text: 'June. Created ACME-9.', at },
];

test('a meeting reads as opening views, responses, and the decision', () => {
  const sections = meetingSections(messages);
  assert.deepEqual(sections.map(s => [s.key, s.messages.length]), [['opening', 2], ['responses', 2], ['decision', 1]]);
  assert.deepEqual(meetingSections(messages.slice(0, 2)).map(s => s.key), ['opening']);
  assert.deepEqual(passedMembers(messages), ['cfo']);
});

test('board labels name who is speaking and who called the meeting', () => {
  assert.equal(liveLabel(null), '');
  assert.equal(liveLabel({ speaker: 'cto', round: 1, startedAt: at, items: [] }), 'cto is speaking…');
  assert.equal(liveLabel({ speaker: 'cto', round: 2, startedAt: at, items: [] }), 'cto is considering a response…');
  assert.equal(liveLabel({ speaker: 'ceo', round: 3, startedAt: at, items: [] }, 'Ada'), "Ada is writing the board's answer…");
  assert.equal(startedByLabel('ceo', 'Ada'), 'Called by Ada');
  assert.equal(startedByLabel('user'), 'Proposed by you');
  assert.equal(listText(['a']), 'a');
  assert.equal(listText(['a', 'b', 'c']), 'a, b and c');
});

test('board routes parse with an optional meeting id', () => {
  assert.deepEqual(parseRoute('/board'), { v: 'board' });
  assert.deepEqual(parseRoute('/board/m_0123456789ab'), { v: 'board', id: 'm_0123456789ab' });
  assert.deepEqual(parseRoute('/board/m_1/x'), { v: 'notfound' });
});
