import type { CeoThread } from './api';

export function threadAge(updatedAt: string | null, now = Date.now()) {
  if (!updatedAt) return '';
  const time = new Date(updatedAt).getTime();
  if (Number.isNaN(time)) return '';
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function threadMeta(thread: CeoThread, now = Date.now()) {
  const parts = [thread.status ? thread.status.replaceAll('_', ' ') : '', threadAge(thread.updatedAt, now), thread.messageCount ? `${thread.messageCount} msg${thread.messageCount === 1 ? '' : 's'}` : 'no messages'];
  return parts.filter(Boolean).join(' · ');
}

export const THREAD_LIST_LIMIT = 10;
const CLOSED = new Set(['done', 'archived']);

export const paneTaskView = (value: unknown): 'thread' | 'ceo' => value === 'ceo' ? 'ceo' : 'thread';

export const isTaskThread = (threadId: string) => /^t_[0-9a-f]{6,32}$/.test(threadId);

export function talkedTaskThreads(threads: CeoThread[]) {
  return threads
    .filter(t => isTaskThread(t.threadId) && t.messageCount > 0)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export const paneCeoList = (value: unknown) => value === true;

export function deleteThreadCopy(name: string, ceoName: string) {
  return {
    title: `Delete the ${name} thread?`,
    body: `Your messages with ${ceoName} in this thread are removed from Waypoint and its Hermes session is archived. The task itself stays on the board.`,
    cta: 'Delete thread',
    busy: 'Deleting…',
  };
}

export function visibleTaskThreads(tasks: CeoThread[], showAll: boolean) {
  const shown = showAll ? tasks : tasks.filter(t => !CLOSED.has(t.status || '')).slice(0, THREAD_LIST_LIMIT);
  return { shown, hidden: tasks.length - shown.length };
}

export function threadGroup(updatedAt: string | null, pinned: boolean, now = new Date()) {
  if (pinned) return 'Pinned';
  if (!updatedAt) return 'Earlier';
  const date = new Date(updatedAt).toDateString();
  if (date === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return date === yesterday.toDateString() ? 'Yesterday' : 'Earlier';
}

export function threadUnread(thread: CeoThread, seen: string | null) {
  return seen === 'unread' || (thread.lastRole === 'ceo' && !!thread.updatedAt && thread.updatedAt !== seen);
}

export function conversationTitle(prompt: string) {
  const text = prompt.trim().replace(/\s+/g, ' ');
  const chars = Array.from(text);
  return chars.length > 58 ? chars.slice(0, 57).join('').trimEnd() + '…' : text;
}

export function restoredThread(id: unknown) {
  return typeof id === 'string' && (isTaskThread(id) || id.startsWith('chat_')) ? id : '';
}
