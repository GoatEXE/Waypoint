import test from 'node:test';
import assert from 'node:assert/strict';
import type { BoardTask } from '../src/api.ts';
import { seatWork } from '../src/seatModel.ts';
import { recentBoardTasks, seatRoster, statusTiles, timeAgo } from '../src/dashboardModel.ts';

const task = (id: string, status: BoardTask['status'], extra: Partial<BoardTask> = {}): BoardTask => ({
  id, board: 'b', number: null, ref: id.toUpperCase(), title: id, body: '', status, assignee: null, createdBy: null,
  createdAt: '2026-12-01T00:00:00Z', startedAt: null, completedAt: null, lastError: null, ...extra,
});

test('status tiles group the board and skip archived tasks', () => {
  const board = [task('a', 'running'), task('b', 'todo'), task('c', 'ready'), task('d', 'triage'), task('e', 'blocked'), task('f', 'review'), task('g', 'done'), task('h', 'archived')];
  assert.deepEqual(statusTiles(board).map(t => [t.key, t.count]), [['running', 1], ['queued', 3], ['blocked', 1], ['review', 1], ['done', 1]]);
});

test('recent tasks sort by last activity and leave out archived ones', () => {
  const board = [
    task('old', 'done', { completedAt: '2026-12-02T00:00:00Z' }),
    task('new', 'running', { startedAt: '2026-12-05T00:00:00Z' }),
    task('gone', 'archived', { completedAt: '2026-12-09T00:00:00Z' }),
    task('mid', 'todo', { createdAt: '2026-12-03T00:00:00Z' }),
  ];
  assert.deepEqual(recentBoardTasks(board).map(t => t.id), ['new', 'mid', 'old']);
  assert.equal(recentBoardTasks(board, 1).length, 1);
});

test('the roster puts busy seats first and shows their current task', () => {
  const seat = (id: string) => ({ id, description: '', model: 'm', provider: 'p' });
  const board = [task('t1', 'running', { assignee: 'dev' }), task('t2', 'blocked', { assignee: 'qa' })];
  const roster = seatRoster([seat('writer'), seat('qa'), seat('dev')], id => seatWork(id, board));
  assert.deepEqual(roster.map(r => [r.seat.id, r.work.state]), [['dev', 'running'], ['qa', 'blocked'], ['writer', 'idle']]);
  assert.equal(roster[0].work.current?.id, 't1');
});

test('activity times read as short relative labels', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  assert.equal(timeAgo('2026-12-09T11:59:50Z', now), 'just now');
  assert.equal(timeAgo('2026-12-09T11:15:00Z', now), '45m ago');
  assert.equal(timeAgo('2026-12-09T07:00:00Z', now), '5h ago');
  assert.equal(timeAgo('2026-12-06T12:00:00Z', now), '3d ago');
  assert.equal(timeAgo('', now), '');
});
