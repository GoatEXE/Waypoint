import type { BoardMeeting, BoardMeetingStatus, BoardMessage } from './api';

export const MEETING_STATUS_LABEL: Record<BoardMeetingStatus, string> = {
  running: 'In session',
  done: 'Decided',
  failed: 'Stopped',
  interrupted: 'Interrupted',
};

export interface MeetingSection { key: 'opening' | 'responses' | 'decision'; title: string; messages: BoardMessage[] }

export function meetingSections(messages: BoardMessage[]): MeetingSection[] {
  const sections: MeetingSection[] = [
    { key: 'opening', title: 'Opening views', messages: messages.filter(m => m.role === 'seat' && m.round !== 2) },
    { key: 'responses', title: 'Responses', messages: messages.filter(m => m.role === 'seat' && m.round === 2) },
    { key: 'decision', title: 'Decision', messages: messages.filter(m => m.role === 'ceo') },
  ];
  return sections.filter(s => s.messages.length);
}

export function passedMembers(messages: BoardMessage[]) {
  return messages.filter(m => m.pass && m.seat).map(m => m.seat!);
}

export function liveLabel(live: BoardMeeting['live'], ceoName = 'CEO') {
  if (!live) return '';
  if (live.speaker === 'ceo') return `${ceoName} is writing the board's answer…`;
  return live.round === 2 ? `${live.speaker} is considering a response…` : `${live.speaker} is speaking…`;
}

export function startedByLabel(startedBy: 'user' | 'ceo', ceoName = 'CEO') {
  return startedBy === 'ceo' ? `Called by ${ceoName}` : 'Proposed by you';
}

export function listText(names: string[]) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
