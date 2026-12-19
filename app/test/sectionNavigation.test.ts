import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute } from '../src/routes.ts';
import { sectionEdits } from '../src/seatDraft.ts';

test('settings sections coexist with legacy connector and GitHub links', () => {
  assert.deepEqual(parseRoute('/settings'), { v: 'settings' });
  for (const settingsSection of ['organization', 'projects', 'connectors', 'desktop']) {
    assert.deepEqual(parseRoute('/settings/' + settingsSection), { v: 'settings', settingsSection });
  }
  assert.deepEqual(parseRoute('/connectors'), { v: 'connectors' });
  for (const id of ['callback', 'installed']) {
    assert.deepEqual(parseRoute('/connectors/github/' + id), { v: 'github', id });
  }
  assert.equal(parseRoute('/settings/unknown').v, 'notfound');
});

test('seat sections and skill details preserve the selected profile', () => {
  assert.deepEqual(parseRoute('/seats/ceo'), { v: 'seat', id: 'ceo' });
  for (const seatSection of ['overview', 'instructions', 'model']) {
    assert.deepEqual(parseRoute('/seats/a%20b/' + seatSection), { v: 'seat', id: 'a b', seatSection });
  }
  assert.deepEqual(parseRoute('/seats/ceo/skills/review'), { v: 'skills', agent: 'ceo', id: 'review' });
  assert.equal(parseRoute('/seats/ceo/memory').seatSection, 'instructions');
  assert.equal(parseRoute('/seats/ceo/model/extra').v, 'notfound');
});

test('saving or discarding a section leaves unrelated drafts intact', () => {
  const saved = { description: 'Design', board: false, soul: '', agents: '', memory: '', user: '', model: { provider: 'a', default: 'b' } };
  const draft = { ...saved, board: true, soul: 'Review', memory: 'Notes', user: 'Preferences', model: { provider: 'x', default: 'y' } };
  const { patch, otherEdits } = sectionEdits(saved, draft, 'instructions', 'memory');
  assert.deepEqual(patch, { memory: 'Notes' });
  assert.deepEqual(otherEdits, { board: true, soul: 'Review', user: 'Preferences', model: draft.model });
  assert.deepEqual(sectionEdits(saved, { ...saved, ...otherEdits }, 'instructions', 'memory').patch, {});
  assert.deepEqual(sectionEdits(saved, draft, 'model').patch, { model: draft.model });
});
