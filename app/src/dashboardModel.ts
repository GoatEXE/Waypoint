import type { BoardStatus, BoardTask, OrgSeat } from './api';
import type { SeatState } from './seatModel';

export interface StatusTile { key: 'running' | 'queued' | 'blocked' | 'review' | 'done'; label: string; count: number }

const TILES: [StatusTile['key'], string, BoardStatus[]][] = [
  ['running', 'Running', ['running']],
  ['queued', 'Queued', ['triage', 'todo', 'ready']],
  ['blocked', 'Blocked', ['blocked']],
  ['review', 'In review', ['review']],
  ['done', 'Done', ['done']],
];

export function statusTiles(board: BoardTask[]): StatusTile[] {
  return TILES.map(([key, label, statuses]) => ({ key, label, count: board.filter(t => statuses.includes(t.status)).length }));
}

export function lastActivity(task: Pick<BoardTask, 'completedAt' | 'startedAt' | 'createdAt'>) {
  return task.completedAt || task.startedAt || task.createdAt || '';
}

export function recentBoardTasks(board: BoardTask[], limit = 8): BoardTask[] {
  return board
    .filter(t => t.status !== 'archived')
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)) || (b.number ?? 0) - (a.number ?? 0))
    .slice(0, limit);
}

const STATE_ORDER: SeatState[] = ['running', 'blocked', 'review', 'queued', 'idle'];

export function seatRoster<W extends { state: SeatState }>(seats: OrgSeat[], workOf: (seatId: string) => W) {
  return seats
    .map(seat => ({ seat, work: workOf(seat.id) }))
    .sort((a, b) => STATE_ORDER.indexOf(a.work.state) - STATE_ORDER.indexOf(b.work.state) || a.seat.id.localeCompare(b.seat.id));
}

export function timeAgo(at: string, now = Date.now()) {
  const then = new Date(at).getTime();
  if (!at || Number.isNaN(then)) return '';
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
