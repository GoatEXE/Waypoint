import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { badRequest, conflict, lifecycleError, notFound } from './errors.js';
import { applyStreamEvent, finalActivity, publicActivity } from './activity.js';
import { runCeoChatChild } from './hermes.js';
import { buildSeatChatArgs } from './seatFeedback.js';

const SEAT_RE = /^[a-z][a-z0-9-]{1,30}$/;
const MEETING_RE = /^m_[0-9a-f]{12}$/;
const TOPIC_MAX = 4000;
const SPEECH_MAX = 16000;
const MEETINGS_LISTED = 100;
const PASS_RE = /^[\s*_`"'.]*pass[\s*_`"'.!]*$/i;

export function isPass(text) {
  return PASS_RE.test(String(text || ''));
}

function speakerLabel(message) {
  if (message.role === 'user') return 'User (proposal)';
  if (message.role === 'ceo') return 'CEO (chair)';
  return `${message.seat}${message.round === 2 ? ' (response)' : ''}`;
}

export function transcript(messages) {
  return messages
    .filter((message) => message.text && !message.pass && !message.failed)
    .map((message) => `${speakerLabel(message)}:\n${message.text}`)
    .join('\n\n');
}

export function openingPrompt(seat, meeting, orgName) {
  const others = meeting.members.filter((member) => member !== seat);
  return `You are ${seat}, a member of the board of ${orgName || 'this organization'}. The board is meeting about the proposal below.${others.length ? ` The other members are ${others.join(', ')}.` : ''} Each member speaks in turn, then each may respond once more after hearing the others, and then the CEO, as chair, gives the board's answer and turns any decision into work.

This is a discussion. Do not create tasks, change files, or start work; the CEO does that after the meeting. Speak from your role: what you recommend, what worries you, and what it would take. Keep it to a few short paragraphs in Markdown.

Meeting so far:

${transcript(meeting.messages)}`;
}

export function responsePrompt(seat, meeting) {
  const lastTurn = meeting.messages.findLastIndex((message) => message.role === 'seat' && message.seat === seat);
  const since = meeting.messages.slice(lastTurn + 1);
  return `Every member has now spoken. Here is what was said after your turn:

${transcript(since) || '(nothing new)'}

You may respond once: add something, push back on a point, or change your position. Keep it short. If you have nothing to add, reply with exactly PASS.`;
}

export function chairPrompt(meeting) {
  return `You are chairing a board meeting as CEO. The members have spoken, and the full meeting is below.

Write the board's answer to the user: the decision or recommendation, the reasoning, and where members disagreed. If the meeting settled on work, create it now the usual way: tasks on the board assigned to the seats whose roles fit, a new project with create_project when the work needs its own repository or home, and a mission when it is a larger outcome. Name every task by ref and every project or mission you created. If the decision needs the user's approval before work starts, say what you would create and ask instead.

Meeting:

${transcript(meeting.messages)}`;
}

export function buildChairArgs(home, meetingId, hermesConfig) {
  return ['chat', '--query-file', '-', '--format', 'stream-json', '--continue', `waypoint-ceo-board-${meetingId}`, '--create-if-missing', '--source', 'tool', '--skills', 'waypoint-ceo-bridge', '--in', home, '--run-budget', String(hermesConfig.ceoRunBudgetSeconds), '--max-turns', String(hermesConfig.ceoMaxTurns)];
}

function summary(meeting) {
  const final = meeting.messages.find((message) => message.role === 'ceo' && !message.failed);
  return { id: meeting.id, topic: meeting.topic.slice(0, 200), status: meeting.status, startedBy: meeting.startedBy, members: meeting.members, createdAt: meeting.createdAt, updatedAt: meeting.updatedAt, outcome: final ? final.text.slice(0, 200) : '' };
}

export class Board {
  constructor({ config, hermes, orgSeats = null, organization = null }) {
    this.config = config;
    this.hermes = hermes;
    this.orgSeats = orgSeats;
    this.organization = organization;
    this.current = null;
    this.running = null;
  }

  get dir() { return path.join(this.config.dataDir, 'board'); }
  get membersFile() { return path.join(this.dir, 'members.json'); }
  meetingFile(id) { return path.join(this.dir, 'meetings', `${id}.json`); }

  async readJson(file, fallback) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
  }

  async writeJson(file, value) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(tmp, file);
  }

  async memberIds() {
    const stored = await this.readJson(this.membersFile, { members: [] });
    return Array.isArray(stored.members) ? stored.members.filter((id) => typeof id === 'string' && SEAT_RE.test(id)) : [];
  }

  async members() {
    const ids = await this.memberIds();
    if (!this.orgSeats) return ids;
    const { seats } = await this.orgSeats.list();
    const present = new Set(seats.map((seat) => seat.id));
    return ids.filter((id) => present.has(id));
  }

  async setMember(seat, member) {
    if (!SEAT_RE.test(String(seat || ''))) throw badRequest('seat must be a seat id');
    if (typeof member !== 'boolean') throw badRequest('board must be true or false');
    const ids = (await this.memberIds()).filter((id) => id !== seat);
    await this.writeJson(this.membersFile, { members: member ? [...ids, seat] : ids });
    return member;
  }

  async readMeeting(id) {
    if (!MEETING_RE.test(String(id || ''))) throw notFound('meeting not found');
    const meeting = await this.readJson(this.meetingFile(id), null);
    if (!meeting) throw notFound('meeting not found');
    if (meeting.status === 'running' && this.current?.id !== id) meeting.status = 'interrupted';
    return meeting;
  }

  async describe() {
    let names = [];
    try { names = await fs.readdir(path.join(this.dir, 'meetings')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const meetings = [];
    for (const name of names) {
      const id = name.replace(/\.json$/, '');
      if (!name.endsWith('.json') || !MEETING_RE.test(id)) continue;
      meetings.push(summary(await this.readMeeting(id)));
    }
    meetings.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { members: await this.members(), meetings: meetings.slice(0, MEETINGS_LISTED), current: this.current?.id || null };
  }

  async meeting(id) {
    const meeting = await this.readMeeting(id);
    const live = this.current?.id === id && this.current.speaker ? { speaker: this.current.speaker, round: this.current.round, startedAt: this.current.startedAt, items: publicActivity(this.current.activity) } : null;
    return { ...meeting, live };
  }

  async convene(input = {}, startedBy = 'user') {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some((key) => key !== 'topic')) throw badRequest('body must be { topic }');
    const topic = typeof input.topic === 'string' ? input.topic.trim() : '';
    if (!topic || topic.length > TOPIC_MAX) throw badRequest(`topic must be 1-${TOPIC_MAX} characters`);
    if (this.current) throw conflict('The board is already meeting. Wait for it to finish, then start another.', { meetingId: this.current.id });
    const members = await this.members();
    if (!members.length) throw badRequest('The board has no members. Appoint seats to the board in their settings first.');
    this.current = { id: `m_${randomBytes(6).toString('hex')}`, speaker: null, round: 0, startedAt: null, activity: [] };
    try {
      await this.hermes.assertCeoTurnReady();
      const at = new Date().toISOString();
      const meeting = { id: this.current.id, topic, startedBy, members, status: 'running', createdAt: at, updatedAt: at, messages: [{ role: 'user', text: topic, at }] };
      await this.writeJson(this.meetingFile(meeting.id), meeting);
      this.running = this.run(meeting).catch((error) => this.hermes.logger?.warn?.('board_meeting_failed', { message: error.message }));
      return { ...meeting, live: null };
    } catch (error) {
      this.current = null;
      throw error;
    }
  }

  async run(meeting) {
    try {
      const org = await this.organization?.get?.().catch(() => null);
      for (const seat of meeting.members) await this.seatTurn(meeting, seat, 1, openingPrompt(seat, meeting, org?.name));
      for (const seat of meeting.members) await this.seatTurn(meeting, seat, 2, responsePrompt(seat, meeting));
      const result = await this.speak(meeting, 'ceo', 3, this.hermes.host.hermes(buildChairArgs(this.hermes.host.home, meeting.id, this.config.hermes)), chairPrompt(meeting));
      if (!result.ok) throw lifecycleError(result.error);
      await this.save(meeting, { status: 'done' });
    } catch (error) {
      await this.save(meeting, { status: 'failed', error: String(error.message || 'The meeting stopped.') }).catch(() => undefined);
    } finally {
      this.current = null;
    }
  }

  async seatTurn(meeting, seat, round, prompt) {
    const command = this.hermes.host.hermes(buildSeatChatArgs(this.hermes.host.home, seat, `waypoint-board-${meeting.id}-${seat}`, this.config.hermes));
    return this.speak(meeting, seat, round, command, prompt);
  }

  async speak(meeting, speaker, round, command, prompt) {
    const startedAt = new Date().toISOString();
    Object.assign(this.current, { speaker, round, startedAt, activity: [] });
    const base = speaker === 'ceo' ? { role: 'ceo' } : { role: 'seat', seat: speaker, round };
    let message;
    try {
      const child = this.hermes.spawnHermes(command, { timeoutMs: this.config.hermes.ceoTurnTimeoutMs });
      const result = await runCeoChatChild(child, prompt, {
        timeoutMs: this.config.hermes.ceoTurnTimeoutMs,
        outputLimitBytes: this.config.hermes.ceoOutputLimitBytes,
        onEvent: (event) => applyStreamEvent(this.current.activity, event, [this.config.bridge.token]),
      });
      const text = String(result.reply || '').trim().slice(0, SPEECH_MAX);
      const items = finalActivity(this.current.activity);
      message = { ...base, text, at: new Date().toISOString(), ...(round === 2 && isPass(text) ? { pass: true } : {}), ...(speaker === 'ceo' && items.length ? { items } : {}) };
    } catch (error) {
      message = { ...base, text: '', at: new Date().toISOString(), failed: true, error: String(error.message || 'No reply.').slice(0, 300) };
    }
    Object.assign(this.current, { speaker: null, activity: [] });
    meeting.messages.push(message);
    await this.save(meeting);
    return message.failed ? { ok: false, error: message.error } : { ok: true };
  }

  async save(meeting, changes = {}) {
    Object.assign(meeting, changes, { updatedAt: new Date().toISOString() });
    await this.writeJson(this.meetingFile(meeting.id), meeting);
  }
}
