import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { badRequest, conflict, lifecycleError, notFound, timeout as timeoutError, runtimeFailure, ceoStopped, modelNotConnected, hermesMissing } from './errors.js';
import { createHermesHost, killTree } from './hermesHost.js';
import { ONBOARDING_SKILL, ONBOARDING_SKILL_NAME } from './onboardingSkill.js';
import { seedCeoUserProfile } from './user.js';
import { AttachmentStore, attachmentPrompt, isImageAttachment, normalizeStoredAttachments, publicAttachment } from './attachments.js';
import { activityDetail, applyStreamEvent, finalActivity, normalizeActivity, publicActivity, pushActivity, streamLineReader } from './activity.js';

export const CEO_CHAT_HINT = 'You are replying in the Waypoint app chat pane, a graphical chat surface. Markdown renders with GitHub flavor: use short paragraphs, bullet or numbered lists, **bold** for labels, `code` for names, paths, and commands, and tables when comparing several items. Never line up columns with spaces. Attachments: images the user attaches reach you directly, and other files arrive as local paths you can open with your file tools. To hand a file back, give its absolute path or URL in plain text.';
const CEO_SETTINGS = [['approvals.single_query_mode', 'approve'], ['kanban.review_dispatch', 'false'], ['platform_hints.cli.replace', CEO_CHAT_HINT]];
const ALLOWED_PROVIDERS = new Set(['openai-codex', 'anthropic', 'openai-api', 'openai']);
const CATALOG_PROVIDERS = ['openai-codex', 'anthropic', 'openai-api'];
const PROVIDER_ALIASES = { openai: 'openai-api' };
const PROVIDER_LABELS = {
  'openai-codex': 'OpenAI Codex',
  anthropic: 'Anthropic Claude',
  'openai-api': 'OpenAI API',
};
const API_MODE_DEFAULTS = {
  'openai-codex': 'codex_responses',
  anthropic: 'anthropic_messages',
  'openai-api': 'codex_responses',
};
const API_KEY_ENV = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', 'openai-api': 'OPENAI_API_KEY' };
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const API_MODE_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const MODEL_CATALOG_TTL_MS = 5 * 60 * 1000;
const AUTH_STATUS_TTL_MS = 30 * 1000;
const CEO_CONVERSATION_FILE = 'hermes-ceo-conversation.json';
const CEO_STATE_FILE = 'hermes-ceo-state.json';
const CEO_CONVERSATION_NAME_RE = /^waypoint-ceo-[A-Za-z0-9_.:-]{8,80}$/;
const CEO_THREADS_DIR = 'ceo-threads';
const GENERAL_THREAD = 'general';
const CHAT_RE = /^chat_[0-9a-f]{32}$/;
const TASK_THREAD_RE = /^t_[0-9a-f]{6,32}$/;
const THREAD_CONTEXT_MAX = 9000;
const SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SKILL_CATEGORY_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const SKILL_SOURCES = new Set(['builtin', 'local', 'hub']);
const WAYPOINT_SKILLS = new Set(['waypoint-ceo-bridge', ONBOARDING_SKILL_NAME]);
const LOCKED_SKILLS = new Set(['waypoint-ceo-bridge', 'waypoint-seat', 'hermes-agent']);
const MAX_SKILLS = 500;
const MAX_SKILL_FILES = 80;
const MAX_SKILL_CHARS = 100_000;
const GATEWAY_READY_ATTEMPTS = 40;
const GATEWAY_READY_DELAY_MS = 500;
const GATEWAY_PID_SCRIPT = `import logging, sys
logging.disable(logging.CRITICAL)
from gateway.status import get_running_pid
sys.stdout.write('\\n' + str(get_running_pid() or 0) + '\\n')`;
const INSPECT_TTL_MS = 3000;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class HermesRuntime {
  constructor(config, logger = undefined, runner = defaultRunner, spawner = defaultSpawner) {
    this.config = config;
    this.logger = logger;
    this.runner = runner;
    this.spawner = spawner;
    this.host = createHermesHost(config);
    this.attachments = new AttachmentStore(path.join(this.host.home, 'waypoint', 'attachments'));
    this.logins = new Map();
    this.modelCatalogCache = new Map();
    this.modelCatalogInflight = new Map();
    this.nativeAuthCache = new Map();
    this.nativeAuthInflight = new Map();
    this.skillMutationLock = Promise.resolve();
    this.organization = null;
    this.users = null;
    this.turns = new Map();
    this.threadLocks = new Set();
    this.chatSummaries = new Map();
  }

  runHermes(args, options = {}) {
    const command = this.host.hermes(args);
    return this.runner(command.command, command.args, { ...options, ...command.options });
  }

  spawnHermes(command, options = {}) {
    return this.spawner(command.command, command.args, { ...options, ...command.options });
  }

  async status(options = {}) {
    let inspected;
    try { inspected = await this.inspect({ allowMissing: true }); }
    catch (error) {
      if (error?.code !== 'hermes_unavailable') throw error;
      inspected = { exists: false, unavailable: error.code };
    }
    const runtime = inspected.exists ? inspected.state : { state: inspected.unavailable || 'missing', running: false };
    const details = inspected.exists && runtime.running
      ? await this.readSafeState().catch((error) => ({ ...defaultSafeState(), diagnostics: { configAvailable: false, message: safeMessage(error.message) } }))
      : { ...defaultSafeState(), diagnostics: { configAvailable: false, message: inspected.unavailable ? "Hermes isn't installed." : 'Hermes CEO is not running.' } };
    if (inspected.exists && runtime.running) await this.attachNativeAuthStatus(details, { fresh: options.nativeAuth === 'fresh' });
    return {
      home: this.host.home,
      runtime,
      model: details.model,
      auth: details.auth,
      diagnostics: details.diagnostics,
      dashboard: { enabled: false, note: 'Native dashboard is not proxied; Waypoint uses allowlisted server-side Hermes CLI calls.' },
    };
  }

  skillScript(script, seat) {
    if (seat === 'ceo') return script;
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(seat) || ['default', 'hermes'].includes(seat)) throw badRequest('Invalid skill profile');
    return `import os
from pathlib import Path
root = Path(os.environ['HERMES_HOME']).resolve()
home = root / 'profiles' / ${JSON.stringify(seat)}
if home.resolve() != home or not home.is_dir() or not (home / 'config.yaml').is_file():
    raise RuntimeError('Seat profile unavailable')
os.environ['HERMES_HOME'] = str(home)
` + script;
  }

  async skills(seat = 'ceo') {
    const inspected = await this.inspect({ allowMissing: true });
    const runtime = inspected.exists ? inspected.state : { state: 'missing', running: false };
    if (!runtime.running) return { available: false, runtime, skills: [], counts: skillCounts([]), message: 'Hermes CEO is not running.' };
    const parsed = await this.readNativeSkills(seat);
    const skills = normalizeSkills(parsed.skills, [this.config.bridge.token]);
    return { available: true, runtime, source: 'native-hermes', scope: seat, skills, counts: skillCounts(skills), checkedAt: new Date().toISOString() };
  }

  async skill(name, seat = 'ceo') {
    name = normalizeSkillName(name);
    const inspected = await this.inspect({ allowMissing: true });
    const runtime = inspected.exists ? inspected.state : { state: 'missing', running: false };
    if (!runtime.running) return { available: false, runtime, skill: null, message: 'Hermes CEO is not running.' };
    const result = await this.execPython(this.skillScript(SKILL_DETAIL_SCRIPT, seat), JSON.stringify({ name }), { outputLimitBytes: 7 * 1024 * 1024 });
    const parsed = parseSkillPayload(result.stdout, 'Hermes skill detail returned an unexpected shape');
    if (parsed.ok !== true || !parsed.skill) {
      if (parsed.error === 'not_found') throw notFound('Hermes skill not found', { name });
      throw lifecycleError('Hermes could not read skill detail');
    }
    return { available: true, runtime, source: 'native-hermes', scope: seat, skill: normalizeSkillDetail(parsed.skill, [this.config.bridge.token]), checkedAt: new Date().toISOString() };
  }

  async updateSkillInstructions(name, input, seat = 'ceo') {
    name = normalizeSkillName(name);
    const { instructions, previous } = input ?? {};
    if (typeof instructions !== 'string' || typeof previous !== 'string' || !instructions.trim() ||
        instructions.length > 1024 * 1024 || previous.length > 1024 * 1024 || instructions.includes('\0')) {
      throw badRequest('Provide the previous and updated skill instructions.');
    }
    if (LOCKED_SKILLS.has(name) || WAYPOINT_SKILLS.has(name)) throw conflict('This skill is managed by Waypoint or Hermes.');
    if ([instructions, previous].some(text => redactSensitiveText(text, [this.config.bridge.token]) !== text)) {
      throw badRequest('Skill instructions containing credentials cannot be edited here.');
    }
    return this.withSkillMutationLock(async () => {
      const current = await this.skill(name, seat);
      if (!current.skill?.editable) throw conflict('Only local skills owned by this profile can be edited.');
      if (current.skill.instructions !== previous) throw conflict('This skill changed. Reload it before saving.');
      const limitError = 'SKILL.md cannot exceed 100,000 characters including metadata.';
      if (Array.from(instructions.replace(/\r\n/g, '\n')).length + current.skill.metadataChars > MAX_SKILL_CHARS) {
        throw badRequest(limitError);
      }
      const result = await this.execPython(this.skillScript(SKILL_DETAIL_SCRIPT, seat),
        JSON.stringify({ name, instructions, previous }), { outputLimitBytes: 7 * 1024 * 1024 });
      const parsed = parseSkillPayload(result.stdout, 'Hermes skill update returned an unexpected shape');
      if (parsed.error === 'stale') throw conflict('This skill changed. Reload it before saving.');
      if (parsed.error === 'limit') throw badRequest(limitError);
      if (parsed.error === 'readonly') throw conflict('This skill is read-only.');
      if (!parsed.ok || !parsed.skill) throw lifecycleError('Hermes could not save the skill instructions.');
      return { skill: normalizeSkillDetail(parsed.skill, [this.config.bridge.token]) };
    });
  }

  async setSkillEnabled(name, input = {}, seat = 'ceo') {
    name = normalizeSkillName(name);
    if (typeof input?.enabled !== 'boolean') throw badRequest('enabled must be a boolean');
    if (LOCKED_SKILLS.has(name) && input.enabled === false) throw conflict('This Hermes skill is locked and cannot be disabled from Waypoint.', { name });
    return this.withSkillMutationLock(async () => {
      const inspected = await this.inspect({ allowMissing: true });
      const runtime = inspected.exists ? inspected.state : { state: 'missing', running: false };
      if (!runtime.running) throw lifecycleError('The Hermes CEO must be running before changing skill availability.', { state: runtime.state });
      const result = await this.execPython(this.skillScript(SET_SKILL_ENABLED_SCRIPT, seat), JSON.stringify({ name, enabled: input.enabled }), { outputLimitBytes: 512 * 1024 });
      const parsed = parseSkillPayload(result.stdout, 'Hermes skill update returned an unexpected shape');
      if (parsed.ok !== true || !Array.isArray(parsed.skills)) {
        if (parsed.error === 'not_found') throw notFound('Hermes skill not found', { name });
        if (parsed.error === 'locked') throw conflict('This Hermes skill is locked and cannot be disabled from Waypoint.', { name });
        throw lifecycleError('Hermes could not update skill availability');
      }
      const skills = normalizeSkills(parsed.skills, [this.config.bridge.token]);
      const skill = skills.find((entry) => entry.name === name);
      if (!skill) throw notFound('Hermes skill not found', { name });
      return { available: true, runtime, source: 'native-hermes', scope: seat, skill, skills, counts: skillCounts(skills), checkedAt: new Date().toISOString() };
    });
  }

  async readNativeSkills(seat = 'ceo') {
    const result = await this.execPython(this.skillScript(LIST_SKILLS_SCRIPT, seat), '', { outputLimitBytes: 512 * 1024 });
    const parsed = parseSkillPayload(result.stdout, 'Hermes skill list returned an unexpected shape');
    if (parsed.ok !== true || !Array.isArray(parsed.skills)) throw lifecycleError('Hermes could not list its skills');
    return parsed;
  }

  async withSkillMutationLock(fn) {
    const run = this.skillMutationLock.catch(() => undefined).then(fn);
    this.skillMutationLock = run;
    return run;
  }

  async lifecycle(action) {
    if (action === 'status') return this.status({ nativeAuth: 'fresh' });
    if (action === 'start') return this.start();
    if (action === 'stop') return this.stop();
    throw lifecycleError('unsupported Hermes lifecycle action', { action });
  }

  async syncRunning() {
    const inspected = await this.inspect({ allowMissing: true });
    if (inspected.exists && inspected.state.running) await this.prepareCeoHome();
  }

  async ceoConversation(threadId = GENERAL_THREAD) {
    const id = normalizeThreadId(threadId);
    const conversation = await this.readCeoConversation(id);
    const live = this.turns.has(id) ? publicLiveTurn(this.turns.get(id)) : null;
    return { threadId: id, sessionId: conversation.sessionId, messages: live ? conversation.messages : markInterruptedTurn(conversation.messages), live, busyThreadId: live ? id : null };
  }

  async listCeoThreads() {
    const threads = [];
    const general = await this.readCeoConversation(GENERAL_THREAD);
    threads.push(threadSummary(GENERAL_THREAD, general));
    let names = [];
    try { names = await fs.readdir(path.join(this.config.dataDir, CEO_THREADS_DIR)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const name of names) {
      const id = name.replace(/\.json$/, '');
      if (!name.endsWith('.json') || !TASK_THREAD_RE.test(id) && !CHAT_RE.test(id)) continue;
      try {
        const summary = this.chatSummaries.get(id) ?? threadSummary(id, await this.readCeoConversation(id));
        if (CHAT_RE.test(id) && !this.threadLocks.has(id) && !this.chatSummaries.has(id)) this.chatSummaries.set(id, summary);
        threads.push({ ...summary });
      }
      catch (error) { if (error.status !== 404) throw error; }
    }
    for (const thread of threads) thread.working = this.turns.has(thread.threadId);
    return { threads, busyThreadId: this.turns.keys().next().value || null };
  }

  lockThread(id) {
    if (this.threadLocks.has(id)) throw conflict('A reply is already active. Wait for the CEO to finish working or stop the reply.', { busyThreadId: id });
    this.threadLocks.add(id);
  }

  async updateCeoThread(threadId, input) {
    const id = threadId === null ? 'chat_' + randomUUID().replaceAll('-', '') : normalizeThreadId(threadId);
    if (!CHAT_RE.test(id)) throw badRequest('Choose a named conversation.');
    this.lockThread(id);
    try {
      const chat = threadId === null ? { messages: [], sessionId: null, meta: { createdAt: new Date().toISOString(), taskIds: [], settled: false, projectId: null } } : await this.readCeoConversation(id);
      const meta = chat.meta;
      if ('title' in input) {
        if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 120) throw badRequest('Enter a conversation title up to 120 characters.');
        meta.title = input.title.trim();
      }
      if ('projectId' in input) meta.projectId = input.projectId;
      if ('settled' in input) {
        if (typeof input.settled !== 'boolean') throw badRequest('Expected a settled flag.');
        meta.settled = input.settled;
      }
      if (input.addTask) meta.taskIds = [...new Set([...meta.taskIds, input.addTask])];
      if (input.removeTask) meta.taskIds = meta.taskIds.filter(task => task !== input.removeTask);
      await this.writeCeoConversation(chat, id);
      return threadSummary(id, chat);
    } finally {
      this.threadLocks.delete(id);
    }
  }

  stopCeoThread(threadId) {
    const turn = this.turns.get(normalizeThreadId(threadId));
    if (!turn) throw conflict('This reply has already finished.');
    turn.stopped = true;
    if (turn.child) turn.child.kill('SIGTERM');
    return { stopping: true };
  }

  async deleteCeoThread(threadId) {
    const id = normalizeThreadId(threadId);
    if (id === GENERAL_THREAD) throw badRequest('The General thread cannot be deleted.');
    this.lockThread(id);
    try {
      const conversation = await this.readCeoConversation(id);
      if (conversation.sessionId) await this.retireCeoSession(conversation.sessionId, id);
      if (!CHAT_RE.test(id)) await this.renewCeoThreadName(id);
      await fs.rm(this.ceoConversationPath(id), { force: true });
      this.chatSummaries.delete(id);
      return { deleted: true, threadId: id };
    } finally {
      this.threadLocks.delete(id);
    }
  }

  async retireCeoSession(sessionId, threadId) {
    const inspected = await this.inspect({ allowMissing: true });
    if (!inspected.exists || !inspected.state.running) throw ceoStopped();
    const title = `waypoint-ceo-${threadId}-deleted-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`;
    const exec = (args) => this.runHermes(['sessions', ...args], { timeoutMs: 30000 });
    const renamed = await exec(['rename', sessionId, title]);
    if (renamed.code !== 0) {
      if (/no session/i.test(`${renamed.stdout || ''}${renamed.stderr || ''}`)) return;
      throw lifecycleError('Hermes could not retire this thread\'s session.');
    }
    const archived = await exec(['archive', '--title', title, '--yes']);
    if (archived.code !== 0) this.logger?.warn?.('ceo_thread_archive_failed', { threadId });
  }

  recordCeoAction(name, detail, status = 'ok') {
    if (this.turns.size !== 1) return;
    const [turn] = this.turns.values();
    pushActivity(turn.activity, { kind: 'action', name, detail: activityDetail(detail, [this.config.bridge.token]), status });
  }

  saveAttachment(input) {
    return this.attachments.save(input);
  }

  readAttachment(id) {
    return this.attachments.read(id);
  }

  async sendCeoMessage(input = {}) {
    const attachments = await this.attachments.resolve(input?.attachments);
    const message = normalizeCeoMessage(input?.message, this.config.hermes.ceoMaxMessageChars, attachments.length > 0);
    const shared = attachments.map(publicAttachment);
    const userExtra = shared.length ? { attachments: shared } : {};
    const threadId = normalizeThreadId(input?.threadId);
    const context = typeof input?.context === 'string' ? input.context.slice(0, THREAD_CONTEXT_MAX) : '';
    this.lockThread(threadId);
    let before = { sessionId: null, messages: [] };
    const turn = { threadId, startedAt: new Date().toISOString(), message: redactSensitiveText(message, [this.config.bridge.token]), attachments: shared, activity: [] };
    this.turns.set(threadId, turn);
    let pendingWritten = false;
    let original;
    try {
      before = await this.readCeoConversation(threadId);
      if (before.meta?.settled) throw conflict('Reopen this conversation to send messages.');
      if (before.meta && !before.meta.title) {
        original = before;
        const chars = Array.from(turn.message.trim().replace(/\s+/g, ' ') || attachmentsLabel(shared));
        const title = chars.length > 58 ? chars.slice(0, 57).join('').trimEnd() + '…' : chars.join('');
        before = { ...before, meta: { ...before.meta, title } };
      }
      await this.writeCeoConversation({ ...before, messages: capMessages([...before.messages, { role: 'user', text: turn.message, at: turn.startedAt, status: 'sent', ...userExtra }], before.meta ? Infinity : this.config.hermes.ceoMaxMessages) }, threadId);
      pendingWritten = true;
      await this.assertCeoTurnReady();
      const body = attachmentPrompt(message, attachments);
      const associations = before.meta ? [
        'Conversation: ' + before.meta.title,
        'Project ID: ' + (before.meta.projectId || 'unassigned'),
        'Linked task IDs: ' + (before.meta.taskIds.join(', ') || 'none'),
      ].join('\n') : '';
      const prompt = associations ? associations + '\n\n' + body : !before.sessionId && context ? `${context}\n\n${body}` : body;
      const images = attachments.filter(isImageAttachment).map((item) => item.path);
      const result = await this.runCeoChat(prompt, before.sessionId, threadId, (event) => this.recordStreamEvent(turn, event), images);
      const sessionId = result.sessionId || before.sessionId;
      if (!sessionId) throw lifecycleError('Hermes CEO did not report a session id for this turn.');
      const reply = normalizeCeoReply(result.reply, this.config.hermes.ceoMaxMessageChars, [this.config.bridge.token]);
      const atUser = turn.startedAt;
      const atCeo = new Date().toISOString();
      const messages = capMessages([...before.messages, { role: 'user', text: turn.message, at: atUser, status: 'sent', ...userExtra }, ...activityMessage(turn), { role: 'ceo', text: reply, at: atCeo, status: 'confirmed' }], before.meta ? Infinity : this.config.hermes.ceoMaxMessages);
      const conversation = { ...before, sessionId, messages };
      await this.writeCeoConversation(conversation, threadId);
      this.logger?.info?.('ceo_turn_completed', { sessionIdPresent: true, messageCount: messages.length, activity: turn.activity.length });
      return { threadId, sessionId, reply, messages };
    } catch (error) {
      if (turn.stopped && error?.details?.outcomeUnknown) {
        const sessionId = error.details.sessionId || before.sessionId;
        const reply = 'Reply stopped. Check any actions already taken before trying again.';
        const messages = [...before.messages, { role: 'user', text: turn.message, at: turn.startedAt, status: 'sent', ...userExtra }, ...activityMessage(turn), { role: 'ceo', text: reply, at: new Date().toISOString(), status: 'outcome_unknown' }];
        await this.writeCeoConversation({ ...before, sessionId, messages }, threadId);
        return { threadId, sessionId, reply, messages };
      }
      if (error?.details?.outcomeUnknown) await this.persistCeoOutcomeUnknown(before, turn, error).catch((persistError) => this.logger?.warn?.('ceo_outcome_marker_failed', { message: persistError.message }));
      else if (pendingWritten) await this.writeCeoConversation(original ?? before, threadId).catch((restoreError) => this.logger?.warn?.('ceo_pending_restore_failed', { message: restoreError.message }));
      throw error;
    } finally {
      this.turns.delete(threadId);
      this.threadLocks.delete(threadId);
    }
  }

  recordStreamEvent(turn, event) {
    applyStreamEvent(turn.activity, event, [this.config.bridge.token]);
  }

  async persistCeoOutcomeUnknown(before, turn, error) {
    const sessionId = error?.details?.sessionId || before.sessionId || null;
    const marker = 'The previous CEO turn ended before Waypoint could confirm the outcome. Do not automatically retry; refresh the conversation and decide whether to send a follow-up.';
    const messages = capMessages([
      ...before.messages,
      { role: 'user', text: turn.message, at: turn.startedAt, status: 'outcome_unknown', ...(turn.attachments?.length ? { attachments: turn.attachments } : {}) },
      ...activityMessage(turn),
      { role: 'ceo', text: marker, at: new Date().toISOString(), status: 'outcome_unknown' },
    ], before.meta ? Infinity : this.config.hermes.ceoMaxMessages);
    await this.writeCeoConversation({ ...before, sessionId, messages }, turn.threadId);
    this.logger?.warn?.('ceo_turn_outcome_unknown', { sessionIdPresent: Boolean(sessionId), messageCount: messages.length });
  }

  async assertCeoTurnReady() {
    const inspected = await this.inspect({ allowMissing: true });
    if (!inspected.exists || !inspected.state.running) throw ceoStopped();
    await this.prepareCeoHome();
    const details = await this.status({ nativeAuth: 'fresh' });
    if (!details.model.configured || !details.model.default) throw modelNotConnected('The CEO has no model connected yet. Choose one in Settings, then retry.');
    const provider = normalizeReadyProvider(details.model.provider);
    if (!provider) throw modelNotConnected('The CEO has no model provider yet. Choose one in Settings, then retry.');
    if (!details.auth?.[provider]?.ready) throw modelNotConnected("The CEO's model provider isn't signed in. Sign in under Connectors, then retry.", { provider });
  }

  ceoConversationPath(threadId = GENERAL_THREAD) {
    const id = normalizeThreadId(threadId);
    if (id === GENERAL_THREAD) return path.join(this.config.dataDir, CEO_CONVERSATION_FILE);
    return path.join(this.config.dataDir, CEO_THREADS_DIR, `${id}.json`);
  }

  ceoStatePath() {
    return path.join(this.config.dataDir, CEO_STATE_FILE);
  }

  async readCeoConversation(threadId = GENERAL_THREAD) {
    try {
      const raw = await fs.readFile(this.ceoConversationPath(threadId), 'utf8');
      return normalizeCeoConversation(JSON.parse(raw), this.config.hermes.ceoMaxMessages, this.config.hermes.ceoMaxMessageChars, [this.config.bridge.token]);
    } catch (error) {
      if (error.code === 'ENOENT' && CHAT_RE.test(threadId)) throw notFound('Conversation no longer exists.');
      if (error.code === 'ENOENT') return { sessionId: null, messages: [] };
      throw lifecycleError('Stored Hermes CEO conversation could not be read.');
    }
  }

  async writeCeoConversation(conversation, threadId = GENERAL_THREAD) {
    const normalized = normalizeCeoConversation(conversation, this.config.hermes.ceoMaxMessages, this.config.hermes.ceoMaxMessageChars, [this.config.bridge.token]);
    const target = this.ceoConversationPath(threadId);
    await writePrivateJson(path.dirname(target), target, normalized);
    if (CHAT_RE.test(threadId)) this.chatSummaries.set(threadId, threadSummary(threadId, normalized));
  }

  async readCeoState() {
    try {
      const raw = await fs.readFile(this.ceoStatePath(), 'utf8');
      const parsed = JSON.parse(raw);
      const conversationName = CEO_CONVERSATION_NAME_RE.test(String(parsed.conversationName || '')) ? parsed.conversationName : '';
      return { conversationName, threadNames: cleanThreadNames(parsed.threadNames) };
    } catch (error) {
      if (error.code === 'ENOENT') return { conversationName: '', threadNames: {} };
      throw lifecycleError('Stored Hermes CEO state could not be read.');
    }
  }

  async writeCeoState(state) {
    const conversationName = CEO_CONVERSATION_NAME_RE.test(String(state.conversationName || '')) ? state.conversationName : freshCeoConversationName();
    const threadNames = cleanThreadNames(state.threadNames);
    await writePrivateJson(this.config.dataDir, this.ceoStatePath(), { conversationName, threadNames });
    return { conversationName, threadNames };
  }

  async ensureCeoConversationName(threadId = GENERAL_THREAD) {
    const state = await this.readCeoState();
    if (threadId !== GENERAL_THREAD) return state.threadNames[threadId] || `waypoint-ceo-${threadId}`;
    if (state.conversationName) return state.conversationName;
    return (await this.writeCeoState({ ...state, conversationName: freshCeoConversationName() })).conversationName;
  }

  async renewCeoThreadName(threadId) {
    const state = await this.readCeoState();
    const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
    await this.writeCeoState({ ...state, threadNames: { ...state.threadNames, [threadId]: `waypoint-ceo-${threadId}-${stamp}-${randomUUID().slice(0, 8)}` } });
  }

  async runCeoChat(message, sessionId, threadId = GENERAL_THREAD, onEvent = undefined, images = []) {
    const conversationName = sessionId ? '' : await this.ensureCeoConversationName(threadId);
    const args = buildCeoChatArgs(this.host.home, sessionId, this.config.hermes, conversationName);
    const command = images.length ? this.host.hermesWithImages(args, images) : this.host.hermes(args);
    const turn = this.turns.get(threadId);
    if (turn?.stopped) throw conflict('Reply stopped.');
    const child = this.spawnHermes(command, { timeoutMs: this.config.hermes.ceoTurnTimeoutMs });
    if (turn) turn.child = child;
    return runCeoChatChild(child, message, { timeoutMs: this.config.hermes.ceoTurnTimeoutMs, outputLimitBytes: this.config.hermes.ceoOutputLimitBytes, onEvent });
  }

  async reconcileStartup() {
    return this.start();
  }


  async prepareCeoHome() {
    if (!this.preparingHome) {
      this.preparingHome = Promise.all([this.seedCeoHome(), this.ensureCeoSettings()])
        .then(() => this.users && seedCeoUserProfile(this, this.users, this.logger))
        .finally(() => { this.preparingHome = null; });
    }
    await this.preparingHome;
  }

  async seedUserProfile() {
    if (!this.users) return null;
    const inspected = await this.inspect({ allowMissing: true });
    if (!inspected.exists || !inspected.state.running) return null;
    return seedCeoUserProfile(this, this.users, this.logger);
  }

  async seedCeoHome() {
    const org = await this.organization?.get();
    const payload = { bridgeBaseUrl: this.config.bridge.baseUrl, bridgeToken: this.config.bridge.token, onboardingSkill: ONBOARDING_SKILL, organization: org ? { name: org.name, ceoName: org.ceoName } : null };
    await this.execPython(WRITE_CEO_HOME_SCRIPT, JSON.stringify(payload));
  }

  async refreshCeoIdentity() {
    const inspected = await this.inspect({ allowMissing: true });
    if (!inspected.exists || !inspected.state.running) return { refreshed: false };
    await this.seedCeoHome();
    return { refreshed: true };
  }

  async ensureCeoSettings() {
    const changed = [];
    const current = await Promise.all(CEO_SETTINGS.map(([key]) => this.runHermes(['config', 'get', key], { timeoutMs: 30000 })));
    for (const [index, [key, value]] of CEO_SETTINGS.entries()) {
      const get = current[index];
      const got = String(get.stdout || '').trim();
      if (get.code === 0 && (got === value || got.toLowerCase() === value)) continue;
      const set = await this.runHermes(['config', 'set', key, value], { timeoutMs: 30000 });
      if (set.code !== 0) throw lifecycleError('Hermes CEO settings could not be configured.', { setting: key });
      changed.push(key);
    }
    return { changed };
  }


  async saveModel(input) {
    const model = normalizeModel(input);
    await this.start();
    await this.execPython(WRITE_MODEL_SCRIPT, JSON.stringify(model));
    return { saved: true, model };
  }

  async modelCatalog(provider = '', options = {}) {
    const providerFilter = provider ? normalizeProvider(provider) : '';
    const requested = providerFilter ? [providerFilter] : CATALOG_PROVIDERS;
    const cached = this.cachedModelCatalog(requested);
    if (!options.refresh) {
      if (cached) return cached;
      return buildFallbackCatalog(requested, 'Native Hermes model catalog has not been refreshed in this service process; using the verified native curated fallback bundled with Waypoint. Use Refresh models to verify current native choices.');
    }
    const fallback = (message) => cached || buildFallbackCatalog(requested, message);
    let inspected;
    try { inspected = await this.inspect({ allowMissing: true }); }
    catch (error) { return fallback(safeMessage(error.message || 'Hermes runtime inspection failed.')); }
    if (!inspected.exists || !inspected.state.running) return fallback('Hermes CEO is not running; using the verified native curated fallback bundled with Waypoint.');
    return this.refreshModelCatalog(requested).catch((error) => fallback(safeMessage(error.message || 'Native Hermes model catalog could not be read.')));
  }

  cachedModelCatalog(requested) {
    const now = Date.now();
    const exact = this.modelCatalogCache.get(catalogCacheKey(requested));
    const broad = requested.length === CATALOG_PROVIDERS.length ? undefined : this.modelCatalogCache.get(catalogCacheKey(CATALOG_PROVIDERS));
    const hit = exact || broad;
    if (!hit) return undefined;
    const ageMs = now - hit.fetchedAt;
    const selected = selectModelCatalog(hit.catalog, requested);
    selected.diagnostics = {
      ...selected.diagnostics,
      source: ageMs <= MODEL_CATALOG_TTL_MS ? 'native-hermes-cache' : 'native-hermes-cache-stale',
      message: ageMs <= MODEL_CATALOG_TTL_MS ? 'Native Hermes model catalog served from cache.' : 'Native Hermes model catalog cache is stale; use Refresh models to verify current choices.',
    };
    return selected;
  }

  async refreshModelCatalog(requested) {
    const key = catalogCacheKey(requested);
    if (this.modelCatalogInflight.has(key)) return this.modelCatalogInflight.get(key);
    const promise = (async () => {
      const result = await this.execPython(READ_MODEL_CATALOG_SCRIPT, JSON.stringify({ providers: requested }));
      const catalog = normalizeModelCatalog(JSON.parse(result.stdout || '{}'), requested);
      this.modelCatalogCache.set(key, { fetchedAt: Date.now(), catalog });
      if (requested.length === CATALOG_PROVIDERS.length) this.modelCatalogCache.set(catalogCacheKey(CATALOG_PROVIDERS), { fetchedAt: Date.now(), catalog });
      return selectModelCatalog(catalog, requested);
    })();
    this.modelCatalogInflight.set(key, promise);
    try { return await promise; }
    finally { this.modelCatalogInflight.delete(key); }
  }

  async saveApiKey(provider, input) {
    provider = normalizeProvider(provider);
    const envName = API_KEY_ENV[provider];
    if (!envName) throw badRequest('API-key fallback is supported here for Anthropic API billing and OpenAI API billing, not Codex subscription OAuth', { provider });
    const apiKey = String(input?.apiKey || '');
    if (apiKey.length < 8 || apiKey.length > 4096 || /[\x00-\x1f\x7f]/.test(apiKey)) throw badRequest('apiKey has an invalid shape');
    await this.start();
    await this.execPython(WRITE_ENV_KEY_SCRIPT, JSON.stringify({ key: envName, value: apiKey }));
    return { provider, configured: true, credentialPresent: true, authMode: 'api-key', authenticated: false, message: 'API key saved to Hermes. Readiness is verified by Hermes when a provider request is made.' };
  }

  async startLogin(provider, input = {}) {
    provider = normalizeProvider(provider);
    if (provider === 'openai-api') throw badRequest('OpenAI API billing uses an API key; native subscription OAuth is available through openai-codex');
    const flow = String(input.flow || (provider === 'openai-codex' ? 'device' : 'authorization-code'));
    if (provider === 'openai-codex' && flow !== 'device') throw badRequest('Codex login currently supports device-code flow in Waypoint; browser PKCE requires a localhost:1455 bridge that is not enabled');
    if (provider === 'anthropic' && flow !== 'authorization-code') throw badRequest('Anthropic OAuth uses an authorization-code flow');
    for (const login of this.logins.values()) {
      if (login.provider === provider && ['pending', 'cancelling'].includes(login.state)) return publicLogin(login);
    }
    await this.start();
    const id = `login_${randomUUID()}`;
    const args = ['auth', 'add', provider, '--type', 'oauth', '--timeout', String(this.config.hermes.loginTimeoutSeconds)];
    if (provider === 'openai-codex') {
      if (flow === 'browser') args.push('--browser'); else args.push('--no-browser');
    } else args.push('--no-browser');
    const child = this.spawnHermes(this.host.hermes(args, { stdin: true }));
    const login = { id, provider, flow, state: 'pending', authUrl: '', userCode: '', outputBuffer: '', requiresCode: provider === 'anthropic', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), message: 'Waiting for provider authorization.' };
    this.logins.set(id, login);
    const onData = (chunk) => this.consumeLoginOutput(login, chunk);
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on?.('error', () => this.finishLogin(login, 'failed', 'Could not start native Hermes login.'));
    child.on?.('close', (code) => {
      if (!['pending', 'cancelling'].includes(login.state)) return;
      this.finishLogin(login, code === 0 ? 'authorized' : 'failed', code === 0 ? 'Provider authorization completed.' : 'Provider authorization did not complete. Start a fresh login and try again.');
    });
    login.child = child;
    return publicLogin(login);
  }

  getLogin(provider, id) {
    provider = normalizeProvider(provider);
    const login = this.logins.get(id);
    if (!login || login.provider !== provider) throw notFound('login not found');
    return publicLogin(login);
  }

  submitLoginCode(provider, id, input) {
    provider = normalizeProvider(provider);
    const login = this.logins.get(id);
    if (!login || login.provider !== provider) throw notFound('login not found');
    if (login.state !== 'pending') throw conflict('login is not pending', { state: login.state });
    if (!login.requiresCode) throw badRequest('this login flow does not accept an authorization code through Waypoint');
    const code = String(input?.code || '').trim();
    if (code.length < 4 || code.length > 2048 || /[\x00-\x1f\x7f]/.test(code)) throw badRequest('authorization code has an invalid shape');
    login.child?.stdin?.write(`${code}\n`);
    login.updatedAt = new Date().toISOString();
    login.message = 'Authorization code submitted to Hermes; waiting for provider confirmation.';
    return publicLogin(login);
  }

  cancelLogin(provider, id) {
    provider = normalizeProvider(provider);
    const login = this.logins.get(id);
    if (!login || login.provider !== provider) throw notFound('login not found');
    if (login.state === 'pending') {
      login.state = 'cancelling';
      login.message = 'Cancellation requested. Hermes may still finish or reject the provider flow; refresh provider status before starting work.';
      login.updatedAt = new Date().toISOString();
      login.child?.kill?.('SIGTERM');
    }
    return publicLogin(login);
  }

  consumeLoginOutput(login, chunk) {
    const text = stripAnsi(String(chunk || ''));
    login.outputBuffer = `${login.outputBuffer || ''}${text}`.slice(-4096);
    const view = login.outputBuffer;
    const url = view.match(/https:\/\/[^\s)]+/i)?.[0];
    if (url && isAllowedAuthUrl(url)) login.authUrl = url;
    const code = view.match(/Enter this code:\s*([A-Z0-9-]{4,32})/is)?.[1] || view.match(/^\s*([A-Z0-9]{4,8}-[A-Z0-9]{4,8})\s*$/m)?.[1];
    if (code) login.userCode = code;
    if (/Authorization code:/i.test(view)) login.requiresCode = true;
    const rejection = loginRejectionMessage(view);
    if (rejection && ['pending', 'cancelling'].includes(login.state)) {
      this.finishLogin(login, 'failed', rejection);
      return;
    }
    if (/Waiting for sign-in|Waiting for provider|Authorization code:/i.test(view)) login.message = login.requiresCode ? 'Open the provider URL, authorize Hermes, then paste the returned authorization code.' : 'Open the provider URL and enter the displayed device code.';
    login.updatedAt = new Date().toISOString();
  }

  finishLogin(login, state, message) {
    if (login.state === 'cancelling') {
      state = 'cancelled';
      message = 'Cancellation requested. Refresh provider status before starting work; Waypoint did not inspect or expose any credential material.';
    }
    login.state = state;
    login.message = message;
    if (state === 'failed' || state === 'cancelled') {
      login.authUrl = '';
      login.userCode = '';
    }
    login.updatedAt = new Date().toISOString();
    delete login.child;
  }



  async readSafeState() {
    const result = await this.execPython(READ_STATE_SCRIPT, '');
    return normalizeSafeState(JSON.parse(result.stdout || '{}'));
  }

  async attachNativeAuthStatus(details, options = {}) {
    const providers = ['openai-codex', 'anthropic', 'openai-api'];
    const statuses = await Promise.all(providers.map((provider) => this.nativeAuthStatus(provider, options)));
    providers.forEach((provider, index) => {
      const native = statuses[index];
      if (!details.auth[provider]) return;
      details.auth[provider].native = native;
      details.auth[provider].authenticated = native.authenticated;
      details.auth[provider].ready = native.authenticated;
    });
    details.auth.openai = { ...details.auth.openai, ...details.auth['openai-api'] };
  }

  async nativeAuthStatus(provider, options = {}) {
    provider = normalizeProvider(provider);
    const cached = this.nativeAuthCache.get(provider);
    if (!options.fresh && cached && Date.now() - cached.checkedAt <= AUTH_STATUS_TTL_MS) return cached.status;
    if (!options.fresh) return { checked: false, authenticated: false, state: 'not_checked', message: 'Native auth status was not checked on this fast status request.' };
    if (this.nativeAuthInflight.has(provider)) return this.nativeAuthInflight.get(provider);
    const promise = (async () => {
      const result = await this.runHermes(['auth', 'status', provider], { timeoutMs: 20000 }).catch(() => ({ code: -1 }));
      const text = stripAnsi(result.stdout || '');
      let status;
      if (result.code !== 0) status = { checked: false, authenticated: false, state: 'unknown', message: 'Native auth status unavailable.' };
      else if (/^\s*(?:[\w-]+:\s*)?(?:logged out|signed out|no (?:\w+ )*credentials|unauthenticated|not (?:authenticated|logged in|signed in|ready))\b/im.test(text)) status = { checked: true, authenticated: false, state: 'logged_out', message: 'Not authenticated with native Hermes auth.' };
      else if (/^\s*(?:[\w-]+:\s*)?(?:authenticated(?: and ready)?|logged in|signed in|ready)\b/im.test(text)) status = { checked: true, authenticated: true, state: 'authenticated', message: 'Native Hermes auth reports authenticated.' };
      else status = { checked: true, authenticated: false, state: 'unknown', message: 'Native Hermes auth status was inconclusive.' };
      this.nativeAuthCache.set(provider, { checkedAt: Date.now(), status });
      return status;
    })();
    this.nativeAuthInflight.set(provider, promise);
    try { return await promise; }
    finally { this.nativeAuthInflight.delete(provider); }
  }

  async execPython(script, input, options = {}) {
    const command = this.host.python(script, options.args || []);
    const result = await this.runner(command.command, command.args, { ...command.options, input, timeoutMs: options.timeoutMs || 30000, outputLimitBytes: options.outputLimitBytes });
    if (result.code !== 0) throw runtimeFailure(result) || lifecycleError('Hermes command failed', { code: result.code });
    return result;
  }

  inspect(options = {}) {
    if (!options.fresh && this.inspected && Date.now() - this.inspected.at < INSPECT_TTL_MS) return Promise.resolve(this.inspected.result);
    if (!options.fresh && this.inspecting) return this.inspecting;
    const run = this.probeGateway().then((result) => {
      this.inspected = { at: Date.now(), result };
      return result;
    }).finally(() => { if (this.inspecting === run) this.inspecting = null; });
    this.inspecting = run;
    return run;
  }

  async probeGateway() {
    const command = this.host.python(GATEWAY_PID_SCRIPT);
    const probe = await this.runner(command.command, command.args, { ...command.options, timeoutMs: 300000 });
    if (probe.code !== 0) {
      if (probe.code === 127 || /No module named/i.test(probe.stderr || '')) throw hermesMissing();
      throw lifecycleError('Hermes gateway status could not be read', { code: probe.code });
    }
    const pid = Number.parseInt(String(probe.stdout || '').trim().split('\n').pop(), 10);
    const running = Number.isInteger(pid) && pid > 0;
    return { exists: true, state: { state: running ? 'running' : 'exited', running, ...(running ? { pid } : {}) } };
  }

  async start() {
    await fs.mkdir(this.host.home, { recursive: true });
    this.host.installShims();
    const inspected = await this.inspect({ fresh: true });
    if (inspected.state.running) { await this.prepareCeoHome(); return { action: 'start', executed: false, status: inspected.state }; }
    await this.seedCeoHome();
    const child = this.spawnHermes(this.host.hermesDetached(['gateway', 'run', '--replace', '--quiet']));
    this.gatewayStartedHere = true;
    child.on?.('error', (error) => this.logger?.warn?.('hermes_gateway_spawn_failed', { message: safeMessage(error.message) }));
    child.unref?.();
    for (let attempt = 0; attempt < GATEWAY_READY_ATTEMPTS; attempt += 1) {
      const state = (await this.inspect({ fresh: true })).state;
      if (state.running) { await this.prepareCeoHome(); return { action: 'start', executed: true, status: state }; }
      await delay(GATEWAY_READY_DELAY_MS);
    }
    throw lifecycleError('Hermes gateway did not start. Run `hermes gateway run` with HERMES_HOME set to the Waypoint Hermes home to see why.', { home: this.host.home });
  }

  async stop() {
    const inspected = await this.inspect({ fresh: true });
    this.gatewayStartedHere = false;
    if (!inspected.state.running) return { action: 'stop', executed: false, status: inspected.state };
    await this.runHermes(['gateway', 'stop'], { timeoutMs: 60000 });
    if ((await this.inspect({ fresh: true })).state.running) killTree({ pid: inspected.state.pid, kill: (signal) => process.kill(inspected.state.pid, signal) });
    return { action: 'stop', executed: true, status: { state: 'exited', running: false } };
  }
}

function normalizeProvider(provider) {
  const value = String(provider || '').trim();
  if (!ALLOWED_PROVIDERS.has(value)) throw badRequest('unsupported provider', { provider: value });
  return PROVIDER_ALIASES[value] || value;
}
function normalizeModel(input = {}) {
  const provider = normalizeProvider(input.provider);
  const defaultModel = String(input.default || input.defaultModel || '').trim();
  if (!MODEL_RE.test(defaultModel)) throw badRequest('default model has an invalid shape');
  const baseUrl = String(input.base_url || input.baseUrl || '').trim();
  if (baseUrl) {
    let parsed;
    try { parsed = new URL(baseUrl); } catch { throw badRequest('base_url must be a valid http(s) URL'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw badRequest('base_url must be a valid http(s) URL');
  }
  const apiMode = String(input.api_mode || input.apiMode || '').trim();
  if (apiMode && !API_MODE_RE.test(apiMode)) throw badRequest('api_mode has an invalid shape');
  return { provider, default: defaultModel, base_url: baseUrl, api_mode: apiMode };
}
function defaultSafeState() {
  return {
    model: { configured: false, provider: '', default: '', base_url: '', api_mode: '' },
    auth: {
      'openai-codex': { credentialPresent: false, oauthPresent: false, apiKeyPresent: false, authenticated: false, ready: false },
      anthropic: { credentialPresent: false, oauthPresent: false, apiKeyPresent: false, authenticated: false, ready: false },
      'openai-api': { credentialPresent: false, oauthPresent: false, apiKeyPresent: false, authenticated: false, ready: false },
      openai: { credentialPresent: false, oauthPresent: false, apiKeyPresent: false, authenticated: false, ready: false },
    },
    diagnostics: { configAvailable: true, message: '' },
  };
}
function normalizeSafeState(value) {
  const base = defaultSafeState();
  return {
    model: { ...base.model, ...(value.model || {}) },
    auth: {
      'openai-codex': { ...base.auth['openai-codex'], ...(value.auth?.['openai-codex'] || {}) },
      anthropic: { ...base.auth.anthropic, ...(value.auth?.anthropic || {}) },
      'openai-api': { ...base.auth['openai-api'], ...(value.auth?.['openai-api'] || value.auth?.openai || {}) },
      openai: { ...base.auth.openai, ...(value.auth?.openai || value.auth?.['openai-api'] || {}) },
    },
    diagnostics: { ...base.diagnostics, ...(value.diagnostics || {}) },
  };
}
function publicLogin(login) {
  return { id: login.id, provider: login.provider, flow: login.flow, state: login.state, authUrl: login.authUrl, userCode: login.userCode, requiresCode: login.requiresCode, startedAt: login.startedAt, updatedAt: login.updatedAt, message: login.message };
}
function loginRejectionMessage(text) {
  const view = String(text || '');
  const rejected = /\binvalid[_ -]?grant\b/i.test(view)
    || /\baccess[_ -]?denied\b/i.test(view)
    || /\bauthori[sz]ation (?:was )?denied\b/i.test(view)
    || /\buser denied\b/i.test(view)
    || /\bprovider (?:rejected|denied)\b/i.test(view)
    || /\bexpired[_ -]?token\b/i.test(view)
    || /\b(?:authorization|authorisation|oauth|login|sign-?in|code|token).{0,40}\bexpired\b/i.test(view)
    || /\bauthori[sz]ation[_ -]?cancel(?:led|ed)\b/i.test(view)
    || /\blogin (?:was )?cancel(?:led|ed)\b/i.test(view)
    || /\bsign-?in (?:was )?cancel(?:led|ed)\b/i.test(view);
  return rejected ? 'Provider rejected or expired the authorization. Start a fresh login and try again.' : '';
}
function stripAnsi(text) { return text.replace(ANSI_RE, ''); }
function isAllowedAuthUrl(url) {
  try {
    const host = new URL(url).host;
    return ['auth.openai.com', 'claude.ai', 'console.anthropic.com'].includes(host);
  } catch { return false; }
}
function safeMessage(message = '') {
  return String(message).replace(/[A-Za-z0-9_=-]{24,}/g, '[redacted]').slice(0, 160);
}
function displayModelName(id) {
  if (id === 'claude-opus-5-5') return 'Claude Opus 5.5';
  return String(id || '').split('/').map((part) => part.split(/[-_]/g).filter(Boolean).map((word) => {
    if (/^(gpt|api|ai|glm|mcp|m2|m3|v[0-9]|[0-9.]+)$/i.test(word)) return word.toUpperCase();
    if (/^[0-9]/.test(word)) return word;
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join(' ')).join(' / ');
}
function catalogModel(id, extra = {}) { return { id, name: displayModelName(id), ...extra }; }
function buildFallbackCatalog(requested = CATALOG_PROVIDERS, message = '') {
  const providers = requested.map((id) => {
    const models = FALLBACK_MODEL_CATALOG[id] || [];
    const preferred = FALLBACK_DEFAULT_MODELS[id] || models[0] || '';
    return {
      id,
      label: PROVIDER_LABELS[id] || id,
      nativeProvider: id,
      default: preferred,
      api_mode: API_MODE_DEFAULTS[id] || '',
      source: 'waypoint-verified-native-fallback',
      models: models.map(catalogModel),
    };
  });
  return { providers, diagnostics: { available: false, source: 'fallback', message } };
}
function uniqueStrings(values) { return [...new Set(values.filter((value) => MODEL_RE.test(String(value || ''))).map(String))]; }
function catalogCacheKey(requested) { return requested.join(','); }
function selectModelCatalog(catalog, requested) {
  const wanted = new Set(requested);
  return {
    providers: (catalog.providers || []).filter((provider) => wanted.has(provider.id)).map((provider) => ({ ...provider, models: [...(provider.models || [])] })),
    diagnostics: { ...(catalog.diagnostics || {}) },
  };
}
function normalizeModelCatalog(value, requested = CATALOG_PROVIDERS) {
  const byId = new Map(Array.isArray(value.providers) ? value.providers.map((p) => [p.id, p]) : []);
  const providers = requested.map((id) => {
    const raw = byId.get(id) || {};
    const models = Array.isArray(raw.models) ? raw.models.map((m) => typeof m === 'string' ? m : m?.id).filter((m) => MODEL_RE.test(String(m || ''))).slice(0, 200) : [];
    const fallback = FALLBACK_MODEL_CATALOG[id] || [];
    const additions = VERIFIED_PROVIDER_COMPATIBILITY_MODELS[id] || [];
    const merged = uniqueStrings(models.length ? [...models, ...additions] : fallback);
    const defaultModel = MODEL_RE.test(String(raw.default || '')) ? String(raw.default) : (FALLBACK_DEFAULT_MODELS[id] || merged[0] || '');
    return {
      id,
      label: String(raw.label || PROVIDER_LABELS[id] || id).slice(0, 80),
      nativeProvider: String(raw.nativeProvider || id).slice(0, 80),
      default: defaultModel,
      api_mode: API_MODE_RE.test(String(raw.api_mode || '')) ? String(raw.api_mode) : (API_MODE_DEFAULTS[id] || ''),
      source: String(raw.source || 'native-hermes').slice(0, 80),
      models: merged.map((model) => catalogModel(model, additions.includes(model) && !models.includes(model) ? { source: 'verified-provider-compatibility', note: 'Verified in current provider documentation; account availability is not guaranteed by Waypoint.' } : {})),
    };
  });
  return { providers, diagnostics: { available: true, source: String(value.source || 'native-hermes').slice(0, 80), message: '' } };
}

const FALLBACK_MODEL_CATALOG = {
  'openai-codex': ['gpt-6-sol', 'gpt-6-sol-900k', 'gpt-6-luna', 'gpt-6-luna-900k', 'gpt-5.6-sol', 'gpt-5.6-sol-900k', 'gpt-5.6-terra', 'gpt-5.6-terra-900k', 'gpt-5.6-luna', 'gpt-5.6-luna-900k', 'gpt-5.5', 'gpt-5.4-mini', 'gpt-5.4', 'gpt-5.4-900k', 'gpt-5.3-codex-spark'],
  anthropic: ['claude-opus-5-5', 'claude-fable-5.1', 'claude-fable-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6', 'claude-opus-4-5-20251101', 'claude-sonnet-4-5-20250929', 'claude-opus-4-20250514', 'claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001'],
  'openai-api': ['gpt-6-sol', 'gpt-6-sol-pro', 'gpt-6-luna', 'gpt-6-luna-pro', 'gpt-5.6-sol', 'gpt-5.6-sol-pro', 'gpt-5.6-terra', 'gpt-5.6-terra-pro', 'gpt-5.6-luna', 'gpt-5.6-luna-pro', 'gpt-5.5', 'gpt-5.5-pro', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5-mini', 'gpt-5.3-codex', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini'],
};
const VERIFIED_PROVIDER_COMPATIBILITY_MODELS = {

  anthropic: ['claude-opus-5-5'],
};
const FALLBACK_DEFAULT_MODELS = { 'openai-codex': 'gpt-6-sol', anthropic: 'claude-opus-5-5', 'openai-api': 'gpt-6-sol' };

const READ_MODEL_CATALOG_SCRIPT = String.raw`
import json
payload=json.loads(open(0,encoding='utf-8').read() or '{}')
requested=payload.get('providers') if isinstance(payload,dict) else []
allowed={'openai-codex':'openai-codex','anthropic':'anthropic','openai-api':'openai-api'}
from hermes_cli.models import provider_model_ids, get_default_model_for_provider
from hermes_cli.providers import get_provider, TRANSPORT_TO_API_MODE
out={'source':'native-hermes-provider_model_ids','providers':[]}
for pid in requested:
 native=allowed.get(str(pid))
 if not native:
  continue
 models=[]
 try:
  models=[str(m) for m in (provider_model_ids(native) or []) if isinstance(m,str) or m]
 except Exception:
  models=[]
 try:
  pdef=get_provider(native, allow_network=False)
 except Exception:
  pdef=None
 transport=getattr(pdef,'transport','') if pdef is not None else ''
 api_mode=TRANSPORT_TO_API_MODE.get(transport,'')
 try:
  default=get_default_model_for_provider(native)
 except Exception:
  default=''
 if (not default) and models:
  default=models[0]
 labels={'openai-codex':'OpenAI Codex','anthropic':'Anthropic Claude','openai-api':'OpenAI API'}
 out['providers'].append({'id':pid,'label':labels.get(pid,pid),'nativeProvider':native,'default':default,'api_mode':api_mode,'source':'native-hermes','models':models})
print(json.dumps(out))
`;

const READ_STATE_SCRIPT = String.raw`
import json, os
out={
 'model': {'configured': False, 'provider':'', 'default':'', 'base_url':'', 'api_mode':''},
 'auth': {
   'openai-codex': {'credentialPresent': False, 'oauthPresent': False, 'apiKeyPresent': False, 'authenticated': False, 'ready': False},
   'anthropic': {'credentialPresent': False, 'oauthPresent': False, 'apiKeyPresent': False, 'authenticated': False, 'ready': False},
   'openai-api': {'credentialPresent': False, 'oauthPresent': False, 'apiKeyPresent': False, 'authenticated': False, 'ready': False},
   'openai': {'credentialPresent': False, 'oauthPresent': False, 'apiKeyPresent': False, 'authenticated': False, 'ready': False},
 },
 'diagnostics': {'configAvailable': True, 'message': ''}
}
try:
 from hermes_cli.config import load_config
 cfg=load_config()
 m=cfg.get('model') if isinstance(cfg,dict) else {}
 if isinstance(m,dict):
  out['model']={'configured': bool(m.get('provider') or m.get('default') or m.get('model')), 'provider':str(m.get('provider') or ''), 'default':str(m.get('default') or m.get('model') or ''), 'base_url':str(m.get('base_url') or ''), 'api_mode':str(m.get('api_mode') or '')}
 elif isinstance(m,str) and m:
  out['model']={'configured': True, 'provider':'', 'default':m, 'base_url':'', 'api_mode':''}
except Exception as e:
 out['diagnostics']={'configAvailable': False, 'message':'Hermes config could not be read.'}
env={}
try:
 for line in open(os.path.join(os.environ['HERMES_HOME'],'.env'),encoding='utf-8'):
  if '=' in line and not line.lstrip().startswith('#'):
   k,v=line.rstrip('\n').split('=',1); env[k]=v
except Exception:
 pass
out['auth']['anthropic']['apiKeyPresent']=bool(env.get('ANTHROPIC_API_KEY'))
out['auth']['openai-api']['apiKeyPresent']=bool(env.get('OPENAI_API_KEY'))
out['auth']['openai']['apiKeyPresent']=bool(env.get('OPENAI_API_KEY'))
for p in out['auth'].values():
 p['credentialPresent']=bool(p.get('apiKeyPresent') or p.get('oauthPresent'))
print(json.dumps(out))
`;

const WRITE_MODEL_SCRIPT = String.raw`
import json
payload=json.loads(open(0,encoding='utf-8').read() or '{}')
from hermes_cli.config import load_config, save_config
cfg=load_config()
if not isinstance(cfg,dict): cfg={}
model=cfg.get('model') if isinstance(cfg.get('model'),dict) else {}
model=dict(model or {})
model['provider']=payload['provider']
model['default']=payload['default']
if payload.get('base_url'):
 model['base_url']=payload['base_url']
else:
 model.pop('base_url',None)
if payload.get('api_mode'):
 model['api_mode']=payload['api_mode']
else:
 model.pop('api_mode',None)
cfg['model']=model
save_config(cfg)
import os
home=os.environ['HERMES_HOME']
os.makedirs(os.path.join(home,'waypoint'),exist_ok=True)
json.dump(payload,open(os.path.join(home,'waypoint','model-settings.json'),'w',encoding='utf-8'),indent=2)
print(json.dumps({'ok':True}))
`;

const WRITE_ENV_KEY_SCRIPT = String.raw`
import json
payload=json.loads(open(0,encoding='utf-8').read() or '{}')
from hermes_cli.credential_lifecycle import save_provider_env_credential
save_provider_env_credential(payload['key'], payload['value'])
print(json.dumps({'ok':True}))
`;

function normalizeReadyProvider(provider) {
  try { return normalizeProvider(provider); } catch { return ''; }
}
function normalizeCeoMessage(message, maxChars, allowEmpty = false) {
  const text = String(message ?? '').trim();
  if (!text && !allowEmpty) throw badRequest('message is required');
  if (text.length > maxChars) throw badRequest('message is too long', { maxChars });
  if (/\x00/.test(text)) throw badRequest('message contains unsupported characters');
  return text;
}
function normalizeCeoReply(reply, maxChars, secrets = []) {
  const text = redactSensitiveText(String(reply || '').trim(), secrets);
  if (!text) throw lifecycleError('Hermes CEO did not return a final reply.');
  return text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars - 1))}…` : text;
}
function normalizeSkillName(name) {
  const value = String(name || '').trim();
  if (!SKILL_NAME_RE.test(value)) throw badRequest('skill name has an invalid shape');
  return value;
}
function parseSkillPayload(stdout, message) {
  try { return JSON.parse(String(stdout || '').trim().split('\n').at(-1) || '{}'); }
  catch { throw lifecycleError(message); }
}
function normalizeSkills(values, secrets = []) {
  const seen = new Set();
  const skills = [];
  for (const value of values) {
    const name = String(value?.name || '');
    if (!SKILL_NAME_RE.test(name) || seen.has(name)) continue;
    seen.add(name);
    const category = String(value?.category || '');
    const description = redactSensitiveText(String(value?.description || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(), secrets).slice(0, 280);
    const locked = Boolean(value?.locked) || LOCKED_SKILLS.has(name);
    skills.push({
      name,
      description,
      category: SKILL_CATEGORY_RE.test(category) ? category : '',
      source: SKILL_SOURCES.has(value?.source) ? value.source : 'local',
      enabled: value?.enabled !== false,
      locked,
      waypoint: WAYPOINT_SKILLS.has(name),
    });
    if (skills.length >= MAX_SKILLS) break;
  }
  return skills.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}
function normalizeSkillDetail(value, secrets = []) {
  const base = normalizeSkills([value], secrets)[0];
  if (!base) throw lifecycleError('Hermes skill detail returned an unexpected shape');
  const overview = redactSensitiveText(String(value?.overview || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(), secrets).slice(0, 1200);
  const files = Array.isArray(value?.files) ? value.files.map((file) => {
    const name = redactSensitiveText(String(file?.name || '').replace(/\\/g, '/').replace(/[\u0000-\u001f\u007f]+/g, ''), secrets).slice(0, 240);
    const size = Number.isInteger(file?.size) && file.size >= 0 ? Math.min(file.size, 10 * 1024 * 1024) : 0;
    return SKILL_DETAIL_FILE_RE.test(name) && !SKILL_DETAIL_SENSITIVE_RE.test(name) ? { name, size } : null;
  }).filter(Boolean).slice(0, MAX_SKILL_FILES) : [];
  const instructions = typeof value.instructions === 'string' ? redactSensitiveText(value.instructions, secrets) : null;
  const editable = value.editable === true && base.source === 'local' && !base.locked && !base.waypoint &&
    instructions !== null && instructions === value.instructions && instructions.length <= 1024 * 1024;
  return { ...base, overview, files, instructions, editable, metadataChars: value.metadataChars ?? 0, characterLimit: MAX_SKILL_CHARS };
}
const SKILL_DETAIL_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._/ -]{0,239}$/;
const SKILL_DETAIL_SENSITIVE_RE = /(^|[._/ -])(auth|token|secret|password|credential|credentials|key|env)([._/ -]|$)/i;
function skillCounts(skills) {
  const counts = { total: skills.length, enabled: 0, disabled: 0, locked: 0, builtin: 0, local: 0, hub: 0 };
  for (const skill of skills) {
    if (skill.enabled) counts.enabled += 1; else counts.disabled += 1;
    if (skill.locked) counts.locked += 1;
    counts[skill.source] += 1;
  }
  return counts;
}

function redactSensitiveText(text, secrets = []) {
  let safe = String(text || '');
  for (const secret of secrets) {
    const value = String(secret || '');
    if (value && value.length >= 8) safe = safe.split(value).join('[redacted:bridge-token]');
  }
  return safe
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [redacted]')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, '[redacted:key]')
    .replace(/\b(api[_-]?key|token|secret|password)\b\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{12,}["']?/gi, '$1=[redacted]')
    .replace(/\b(api[_-]?key|token|secret|password)\b\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [redacted]');
}
function capMessages(messages, maxMessages) {
  return messages.slice(-maxMessages);
}
async function writePrivateJson(dataDir, target, value) {
  await fs.mkdir(dataDir, { recursive: true });
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(tmp, target);
  try { await fs.chmod(target, 0o600); } catch {   }
}
function cleanThreadNames(value) {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value).filter(([id, name]) => TASK_THREAD_RE.test(id) && CEO_CONVERSATION_NAME_RE.test(String(name))));
}
function freshCeoConversationName() {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `waypoint-ceo-${stamp}-${randomUUID().slice(0, 8)}`;
}
function normalizeCeoConversation(value = {}, maxMessages = 100, maxChars = 4000, secrets = []) {
  const sessionId = typeof value.sessionId === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(value.sessionId) ? value.sessionId : null;
  const messages = Array.isArray(value.messages) ? value.messages.filter((message) => (['user', 'ceo'].includes(message?.role) && typeof message.text === 'string' || message?.role === 'activity' && Array.isArray(message.items)) && typeof message.at === 'string').map((message) => {
    if (message.role === 'activity') return { role: 'activity', at: message.at, items: normalizeActivity(message.items, secrets) };
    const normalized = {
      role: message.role,
      text: redactSensitiveText(message.text, secrets).slice(0, maxChars),
      at: message.at,
    };
    if (['sent', 'confirmed', 'outcome_unknown'].includes(message.status)) normalized.status = message.status;
    const attachments = message.role === 'user' ? normalizeStoredAttachments(message.attachments) : [];
    if (attachments.length) normalized.attachments = attachments;
    return normalized;
  }) : [];
  return { ...(value.meta ? { meta: value.meta } : {}), sessionId, messages: value.meta ? messages : capMessages(messages, maxMessages) };
}
function normalizeThreadId(value) {
  const id = value == null || value === '' ? GENERAL_THREAD : String(value);
  if (id !== GENERAL_THREAD && !TASK_THREAD_RE.test(id) && !CHAT_RE.test(id)) throw badRequest('Invalid threadId');
  return id;
}
export function markInterruptedTurn(messages) {
  const last = messages.at(-1);
  if (last?.role !== 'user' || last.status !== 'sent') return messages;
  return [...messages.slice(0, -1), { ...last, status: 'outcome_unknown' }];
}
function activityMessage(turn) {
  if (!turn.activity.length) return [];
  return [{ role: 'activity', at: turn.activity[0].at, items: finalActivity(turn.activity) }];
}
function publicLiveTurn(turn) {
  return { startedAt: turn.startedAt, message: turn.message, ...(turn.attachments?.length ? { attachments: turn.attachments } : {}), items: publicActivity(turn.activity) };
}
function attachmentsLabel(attachments = []) {
  if (!attachments?.length) return '';
  const images = attachments.filter(isImageAttachment).length;
  if (images === attachments.length) return images === 1 ? 'Sent an image' : `Sent ${images} images`;
  return attachments.length === 1 ? 'Sent a file' : `Sent ${attachments.length} files`;
}
function threadSummary(id, conversation) {
  const spoken = conversation.messages.filter((message) => message.role !== 'activity');
  const last = spoken.at(-1);
  const meta = conversation.meta && { title: 'New chat', ...conversation.meta };
  return { ...meta, threadId: id, lastRole: last?.role, messageCount: spoken.length, updatedAt: last?.at || conversation.meta?.createdAt || null, lastText: last ? (last.text || attachmentsLabel(last.attachments)).slice(0, 120) : '' };
}
function buildCeoChatArgs(home, sessionId, hermesConfig, conversationName = '') {
  const args = ['chat', '--query-file', '-', '--format', 'stream-json'];
  if (sessionId) args.push('--resume', sessionId, '--no-restore-cwd');
  else args.push('--continue', CEO_CONVERSATION_NAME_RE.test(conversationName) ? conversationName : freshCeoConversationName(), '--create-if-missing');
  args.push('--source', 'tool', '--skills', 'waypoint-ceo-bridge', '--in', home, '--run-budget', String(hermesConfig.ceoRunBudgetSeconds), '--max-turns', String(hermesConfig.ceoMaxTurns));
  return args;
}
export function runCeoChatChild(child, message, { timeoutMs, outputLimitBytes, onEvent = undefined }) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    const emitLines = onEvent ? streamLineReader(onEvent, outputLimitBytes) : () => {};
    let settled = false;
    let timedOut = false;
    const append = (current, chunk) => (current + String(chunk || '')).slice(-outputLimitBytes);
    const outcomeDetails = (extra = {}) => {
      const partial = parseCeoStreamJson(stdout);
      return {
        outcomeUnknown: true,
        sessionId: partial.sessionId || undefined,
        retry: 'Do not automatically retry this turn. Refresh the conversation, inspect the persisted outcome marker, then decide whether to send a follow-up.',
        ...extra,
      };
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const outerTimeoutMs = timeoutMs + Math.min(5000, Math.max(50, timeoutMs));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill?.('SIGTERM');
      setTimeout(() => child.kill?.('SIGKILL'), 2000).unref?.();
    }, outerTimeoutMs);
    child.stdout?.on('data', (chunk) => { stdout = append(stdout, chunk); emitLines(chunk); });
    child.stderr?.on('data', (chunk) => {   });
    child.stdin?.on?.('error', () => {});
    child.on?.('error', () => finish(reject, lifecycleError('Hermes CEO turn could not be started.')));
    child.on?.('close', (code, signal) => {
      if (timedOut) return finish(reject, timeoutError('Hermes CEO turn outcome is unknown because it exceeded its timeout. Do not automatically retry; refresh the conversation before sending a follow-up.', outcomeDetails({ timedOut: true })));
      if (code !== 0) return finish(reject, lifecycleError('Hermes CEO turn outcome is unknown because Hermes exited before Waypoint could confirm completion. Do not automatically retry; refresh the conversation before sending a follow-up.', outcomeDetails({ code: Number.isInteger(code) ? code : 1, signal: signal || undefined })));
      try {
        const parsed = parseCeoStreamJson(stdout);
        if (!parsed.reply) throw lifecycleError('Hermes CEO turn outcome is unknown because no final assistant reply was found. Do not automatically retry; refresh the conversation before sending a follow-up.', outcomeDetails());
        finish(resolve, parsed);
      } catch (error) { finish(reject, error); }
    });
    child.stdin?.write?.(message);
    child.stdin?.end?.();
  });
}
function parseCeoStreamJson(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).filter((line) => line.trim());
  let sessionId = '';
  let textReply = '';
  let finalReply = '';
  for (const line of lines) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (isToolOrUserEvent(event)) continue;
    sessionId ||= extractSessionId(event);
    const type = String(event.type || event.event || '');
    if (/^result$/i.test(type)) {
      sessionId = extractSessionId(event) || sessionId;
      finalReply = typeof event.text === 'string' ? event.text : '';
      break;
    }
    if (/^text$/i.test(type) && isAssistantTextEvent(event) && typeof event.text === 'string') textReply += event.text;
  }
  return { sessionId, reply: finalReply || textReply };
}
function extractSessionId(event) {
  const candidates = [event.sessionId, event.session_id, event.session?.id, event.conversationId, event.conversation_id];
  if (/session/i.test(String(event.type || ''))) candidates.push(event.id);
  return candidates.find((value) => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,200}$/.test(value)) || '';
}
function isToolOrUserEvent(event = {}) {
  const type = String(event.type || event.event || '').toLowerCase();
  const subtype = String(event.subtype || '').toLowerCase();
  const role = String(event.role || '').toLowerCase();
  return ['tool', 'function', 'user'].includes(role) || /tool|function|user|input|query|prompt/.test(type) || /tool|function|user|input|query|prompt/.test(subtype);
}
function isAssistantTextEvent(event = {}) {
  const role = String(event.role || '').toLowerCase();
  return !role || role === 'assistant' || role === 'ceo';
}

const LIST_SKILLS_SCRIPT = String.raw`
import contextlib, io, json, logging, sys
logging.disable(logging.CRITICAL)
LOCKED={'waypoint-ceo-bridge','hermes-agent'}
def inventory():
 from hermes_cli.config import load_config
 from hermes_cli.skills_config import get_disabled_skills
 from tools.skills_hub import HubLockFile
 from tools.skills_sync import _read_manifest
 import tools.skills_tool as st
 find_all_skills=getattr(st,'find_all_skills',None) or st._find_all_skills
 hub={e.get('name') for e in HubLockFile().list_installed()}
 builtin=set(_read_manifest())
 disabled=set(get_disabled_skills(load_config()))
 skills=[]
 for s in find_all_skills(skip_disabled=True):
  name=s.get('name')
  if not name: continue
  source='hub' if name in hub else ('builtin' if name in builtin else 'local')
  skills.append({'name':name,'description':s.get('description') or '','category':s.get('category') or '','source':source,'enabled':name not in disabled,'locked':name in LOCKED})
 return skills
try:
 with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
  skills=inventory()
 out={'ok':True,'skills':skills}
except Exception as e:
 out={'ok':False,'error':type(e).__name__}
sys.stdout.write('\n'+json.dumps(out)+'\n')
`;

const SET_SKILL_ENABLED_SCRIPT = String.raw`
import contextlib, io, json, logging, re, sys
logging.disable(logging.CRITICAL)
LOCKED={'waypoint-ceo-bridge','hermes-agent'}
NAME_RE=re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
def inventory():
 from hermes_cli.config import load_config
 from hermes_cli.skills_config import get_disabled_skills
 from tools.skills_hub import HubLockFile
 from tools.skills_sync import _read_manifest
 import tools.skills_tool as st
 find_all_skills=getattr(st,'find_all_skills',None) or st._find_all_skills
 hub={e.get('name') for e in HubLockFile().list_installed()}
 builtin=set(_read_manifest())
 disabled=set(get_disabled_skills(load_config()))
 skills=[]
 for s in find_all_skills(skip_disabled=True):
  name=s.get('name')
  if not name: continue
  source='hub' if name in hub else ('builtin' if name in builtin else 'local')
  skills.append({'name':name,'description':s.get('description') or '','category':s.get('category') or '','source':source,'enabled':name not in disabled,'locked':name in LOCKED})
 return skills
try:
 payload=json.loads(open(0,encoding='utf-8').read() or '{}')
 name=str(payload.get('name') or '')
 enabled=payload.get('enabled')
 if not NAME_RE.match(name) or not isinstance(enabled,bool):
  out={'ok':False,'error':'bad_request'}
 elif name in LOCKED and enabled is False:
  out={'ok':False,'error':'locked'}
 else:
  with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
   skills=inventory()
   known={s['name'] for s in skills}
   if name not in known:
    out={'ok':False,'error':'not_found'}
   else:
    from hermes_cli.config import load_config
    from hermes_cli.skills_config import get_disabled_skills, save_disabled_skills
    cfg=load_config()
    disabled=set(get_disabled_skills(cfg))
    if enabled: disabled.discard(name)
    else: disabled.add(name)
    save_disabled_skills(cfg, disabled)
    skills=inventory()
    out={'ok':True,'skills':skills}
except Exception as e:
 out={'ok':False,'error':type(e).__name__}
sys.stdout.write('\n'+json.dumps(out)+'\n')
`;

const SKILL_DETAIL_SCRIPT = String.raw`
import contextlib, io, json, logging, os, re, sys
from pathlib import Path
logging.disable(logging.CRITICAL)
LOCKED={'waypoint-ceo-bridge','hermes-agent'}
NAME_RE=re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
SENSITIVE_RE=re.compile(r'(^|[._/-])(auth|token|secret|password|credential|credentials|key|env)([._/-]|$)', re.I)
def safe_overview(text):
 body='\n'.join([line.strip() for line in str(text or '').splitlines() if line.strip() and not line.lstrip().startswith('---')])
 return body[:1200]
def inventory():
 from hermes_cli.config import load_config
 from hermes_cli.skills_config import get_disabled_skills
 from tools.skills_hub import HubLockFile
 from tools.skills_sync import _read_manifest
 import tools.skills_tool as st
 find_all_skills=getattr(st,'find_all_skills',None) or st._find_all_skills
 hub={e.get('name') for e in HubLockFile().list_installed()}
 builtin=set(_read_manifest())
 disabled=set(get_disabled_skills(load_config()))
 skills=[]
 for s in find_all_skills(skip_disabled=True):
  name=s.get('name')
  if not name: continue
  source='hub' if name in hub else ('builtin' if name in builtin else 'local')
  skills.append({'name':name,'description':s.get('description') or '','category':s.get('category') or '','source':source,'enabled':name not in disabled,'locked':name in LOCKED})
 return skills
def skill_body(skill_md):
 path=Path(skill_md)
 if path.name != 'SKILL.md' or path.is_symlink() or not path.is_file():
  return None
 with path.open(encoding='utf-8-sig',errors='replace') as handle:
  text=handle.read(1024*1024+1)
 if len(text)>1024*1024:
  raise ValueError('Skill exceeds the reader limit')
 header=re.match(r'\A---[ \t]*\n.*?^---[ \t]*(?:\n|\Z)', text, re.M|re.S)
 if not header:
  return text, 0
 return text[header.end():], header.end() + int(not header.group().endswith('\n'))
def find_skill_root(target):
 from tools import skills_tool as st
 catalog=getattr(st,'_skill_catalog',None)
 if catalog:
  for entry in catalog(skip_disabled=True):
   if entry.get('load_name')==target and entry.get('path'):
    return Path(entry['path']).parent, skill_body(entry['path'])
  return None, None
 from agent.skill_utils import iter_project_skill_files, iter_skill_index_files
 project_dirs, dirs_to_scan, _ = st._skill_search_dirs()
 for scan_dir in dirs_to_scan:
  iterator = iter_project_skill_files if scan_dir in project_dirs else lambda d: iter_skill_index_files(d, 'SKILL.md')
  for skill_md in iterator(scan_dir):
   if any(part in st._EXCLUDED_SKILL_DIRS for part in skill_md.parts):
    continue
   try:
    frontmatter, body = st._parse_frontmatter(st._read_skill_text(skill_md)[:4000])
    if not st.skill_matches_platform(frontmatter) or not st.skill_matches_environment(frontmatter) or not st.skill_matches_apps(frontmatter):
     continue
    name = str(frontmatter.get('name') or skill_md.parent.name)[:st.MAX_NAME_LENGTH]
    if name == target:
     return skill_md.parent, skill_body(skill_md)
   except Exception:
    continue
 return None, None
def editable_skill(root, skill, body):
 if root is None or body is None or skill['locked'] or skill['source'] != 'local':
  return False
 folder=Path(os.environ['HERMES_HOME']).resolve() / 'skills'
 path=Path(root).absolute() / 'SKILL.md'
 return folder in path.parents and path.resolve()==path and path.is_file() and os.access(path, os.W_OK) and '\ufffd' not in body
def save_body(root, previous, instructions):
 import tempfile
 path=Path(root) / 'SKILL.md'
 raw=path.read_bytes()
 text=raw.decode('utf-8-sig').replace('\r\n','\n')
 if skill_body(path)[0]!=previous or not text.endswith(previous):
  return False
 header=re.match(rb'\A(?:\xef\xbb\xbf)?---[ \t]*\r?\n.*?^---[ \t]*(?:\r?\n|\Z)',raw,re.M|re.S)
 prefix=header.group() if header else (b'\xef\xbb\xbf' if raw.startswith(b'\xef\xbb\xbf') else b'')
 newline=b'\r\n' if b'\r\n' in raw else b'\n'
 if not header and re.match(r'^---[ \t]*(?:\r?\n|$)',instructions):
  raise PermissionError('readonly')
 if header and not prefix.endswith(b'\n'):
  prefix+=newline
 output=prefix+instructions.replace('\r\n','\n').encode('utf-8').replace(b'\n',newline)
 if len(output.decode('utf-8-sig').replace('\r\n','\n'))>${MAX_SKILL_CHARS}:
  raise RuntimeError('limit')
 with tempfile.NamedTemporaryFile(dir=root,delete=False) as handle:
  tmp=Path(handle.name)
  handle.write(output)
 try:
  if path.read_bytes()!=raw:
   return False
  os.replace(tmp,path)
 finally:
  tmp.unlink(missing_ok=True)
 return True
def files_for(root):
 files=[]
 if root is None:
  return files
 root=Path(root).resolve()
 for current, dirs, names in os.walk(root, followlinks=False):
  dirs[:] = [d for d in sorted(dirs) if not d.startswith('.') and not SENSITIVE_RE.search(d)]
  for filename in sorted(names):
   if filename.startswith('.') or SENSITIVE_RE.search(filename):
    continue
   path=Path(current, filename)
   try:
    resolved=path.resolve()
    if root not in resolved.parents and resolved != root:
     continue
    rel=resolved.relative_to(root).as_posix()
    if len(rel) > 240 or SENSITIVE_RE.search(rel):
     continue
    files.append({'name': rel, 'size': min(int(path.stat().st_size), 10*1024*1024)})
   except Exception:
    continue
   if len(files) >= 80:
    return files
 return files
try:
 payload=json.loads(open(0,encoding='utf-8').read() or '{}')
 name=str(payload.get('name') or '')
 if not NAME_RE.match(name):
  out={'ok':False,'error':'bad_request'}
 else:
  with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
   skills=inventory()
   by_name={s['name']:s for s in skills}
   if name not in by_name:
    out={'ok':False,'error':'not_found'}
   else:
    root, content = find_skill_root(name)
    body, metadata_chars = content if content is not None else (None, 0)
    skill=dict(by_name[name])
    skill['editable']=editable_skill(root,skill,body)
    if 'instructions' in payload:
     if not skill['editable']:
      raise PermissionError('readonly')
     if not save_body(root,payload['previous'],payload['instructions']):
      raise RuntimeError('stale')
     body, metadata_chars=skill_body(root/'SKILL.md')
    skill['metadataChars']=metadata_chars
    skill['instructions']=body
    skill['overview']=safe_overview(body)
    skill['files']=files_for(root)
    out={'ok':True,'skill':skill}
except (PermissionError, RuntimeError) as e:
 out={'ok':False,'error':str(e) if str(e) in ('stale','readonly','limit') else type(e).__name__}
except Exception as e:
 out={'ok':False,'error':type(e).__name__}
sys.stdout.write('\n'+json.dumps(out)+'\n')
`;

const WRITE_CEO_HOME_SCRIPT = String.raw`
import json, os
p=json.loads(open(0,encoding='utf-8').read() or '{}')
home=os.environ['HERMES_HOME']
def safe_chmod(path,mode):
 try: os.chmod(path,mode)
 except Exception: pass
os.makedirs(home,exist_ok=True)
os.makedirs(os.path.join(home,'skills','waypoint-ceo'),exist_ok=True)
os.makedirs(os.path.join(home,'waypoint'),exist_ok=True)
for d in [os.path.join(home,'skills'), os.path.join(home,'skills','waypoint-ceo'), os.path.join(home,'waypoint')]:
 safe_chmod(d,0o700)
soul_path=os.path.join(home,'SOUL.md')
if not os.path.exists(soul_path) or os.path.getsize(soul_path)==0:
 soul="# Waypoint CEO profile\n\nYou are the Waypoint CEO agent. The user directs strategy and approvals. Your role is to hire seats, delegate work to them on the task board, keep it moving, and report evidence. Seats execute implementation work; do not perform project tasks yourself unless the user explicitly asks.\n\nUse the Waypoint bridge only for project records. Do not request or print provider credentials.\n"
 open(soul_path,'w',encoding='utf-8').write(soul)
safe_chmod(soul_path,0o600)
skill="---\nname: waypoint-ceo-bridge\ndescription: Use for Waypoint organization work: seats, the task board, and projects.\n---\n\n# Waypoint CEO\n\nYou run this organization. The user directs strategy and approvals; you delegate and keep work moving. Seats do the work.\n\n## Seats\nSeats are Hermes profiles in your own install (\"hermes profile list\"). To hire a seat, create a profile (--clone-from the most similar existing seat to copy its skills, or start fresh) and describe it with \"hermes profile describe <id> --text\". Ask the user before hiring unless their request says you may.\nEach seat has a role, shown in its description in \"hermes profile list\". Give a seat only work that fits its role. When no seat fits the work, ask the user to hire one; never hand it to a seat outside its role.\n\n## Work goes on the board\nDelegate work as kanban tasks assigned to the seat whose role fits it (\"hermes kanban create ... --assignee <seat>\"). The gateway's dispatcher starts them; follow progress with \"hermes kanban show\". Keep discussion on the task's comments: the user follows the same thread in Waypoint. Quick questions you can answer yourself do not need a task. Seats hand finished work to the user for approval (review) and queue the next step as a child task that starts once the user approves; you do not need to move work along after review. The user sees tasks by ref (for example SUN-3); the bridge tool list_tasks {} maps refs to board ids. Call tasks by their ref when you talk to the user.\n\n## Pods\nA pod is a team for one piece of work: its own board (pod-<name>) and clones of the seats it needs (<name>-<seat>), each told who its podmates are so they can work together through tasks and comments. Single-seat work goes on the main board, with no pod. Work that needs different seats at the same time can also run on the main board, one task per seat. When several pieces of work need the same seat at the same time, create one pod per piece, with the seats that piece needs, instead of queueing them on one seat or giving them to seats outside their role. A pod also fits one piece of work where several seats must work closely together. Create one with the bridge tool create_pod { name, purpose, seats: [seat ids], durable?, lead? }. A pod with more than one seat has a lead: the seat you name in lead, or else the first seat listed. Pick the seat whose role fits running the work. Give the pod its work as one task for the lead with \"hermes kanban --board pod-<name> create ... --assignee <name>-<lead seat>\"; the lead splits it among podmates and hands in one result. set_pod_lead { pod, lead } changes the lead. Close it with close_pod { pod } when the work is done unless it is durable. list_pods {} shows pods and their seats. You do not need the user's approval to create or close a pod.\n\n## Routines\nFor recurring work, propose_routine { name, instructions, owner, project, cron, zone } creates a paused proposal. Use ceo or an individual seat id, an ongoing Waypoint project id, a numeric five-field cron expression, and a confirmed IANA time zone. Tell the user to review and approve it in Routines. Never start it yourself.\n\n## Projects\nThe Waypoint bridge endpoint and token are in {bridge_path}; never print the token. POST { \"tool\": \"...\", \"args\": { ... } } with Authorization: Bearer <token>.\n- list_projects {}, create_project { name, purpose?, repo? } where repo is owner/name on GitHub.\nEvery task belongs to a project. Each project has a Hermes project (hermesProject in list_projects, for example wp-1a2b3c4d5e). Create every task with --project <hermesProject> (kanban_create: project): use the confirmed ongoing project, including work without a repository. When unconfirmed, suggest an existing project or a name and purpose. Let the user edit, accept or decline. Wait for explicit confirmation before creating a project or delegating. Never recreate a placeholder project. In a project with a repo the seat works in its own git worktree of that repo. Tasks a seat creates inherit its project. hermesProject is null for a minute after the project is created while it is set up.\ntaskId is a board task id such as t_1a2b3c4d.\n\n## Board\nThe board is the organization's leadership: seats the user appointed to it. A board meeting is a discussion: each member gives a view, each may respond once after hearing the others, and then you, as chair, give the board's answer and create the work it decided on. Convene one with the bridge tool convene_board { topic } when the user asks for the board, or for a decision big enough that they would want leadership to weigh in. Write the topic as the question or proposal the board should answer, with the context it needs. The meeting runs on its own: tell the user it has started and that they can follow it on the Board page, and do not wait for it. list_board {} shows the members and recent meetings; board_meeting { meetingId } shows a full meeting.\n"
org=p.get('organization') or {}
if org.get('name'):
 skill += "\n## Identity\nYour name is %s. You are the CEO of the organization %s. Use this name when introducing yourself.\n" % (str(org.get('ceoName') or 'CEO'), json.dumps(str(org['name']), ensure_ascii=False))
if p.get('onboardingSkill'):
 onboarding_dir=os.path.join(home,'skills','waypoint-onboarding')
 os.makedirs(onboarding_dir,exist_ok=True)
 safe_chmod(onboarding_dir,0o700)
 onboarding_path=os.path.join(onboarding_dir,'SKILL.md')
 open(onboarding_path,'w',encoding='utf-8').write(p['onboardingSkill'])
 safe_chmod(onboarding_path,0o600)
skill_path=os.path.join(home,'skills','waypoint-ceo','SKILL.md')
open(skill_path,'w',encoding='utf-8').write(skill)
safe_chmod(skill_path,0o600)
ceo_home=os.path.join(home,'home')
os.makedirs(ceo_home,exist_ok=True)
safe_chmod(ceo_home,0o700)
gitconfig=os.path.join(ceo_home,'.gitconfig')
if not os.path.lexists(gitconfig):
 open(gitconfig,'w',encoding='utf-8').write('[user]\n\tname = ceo (Waypoint)\n\temail = ceo@waypoint.local\n')
 safe_chmod(gitconfig,0o600)
bridge={'baseUrl':p.get('bridgeBaseUrl',''), 'token':p.get('bridgeToken','')}
path=os.path.join(home,'waypoint','bridge.json')
open(path,'w',encoding='utf-8').write(json.dumps(bridge,indent=2))
safe_chmod(path,0o600)
print(json.dumps({'ok':True}))
`;

function spawnOptions(options = {}) {
  return { stdio: options.stdio || ['pipe', 'pipe', 'pipe'], env: options.env, windowsHide: options.windowsHide, detached: options.detached ?? process.platform !== 'win32' };
}
function defaultRunner(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, spawnOptions(options));
    let stdout = '';
    let stderr = '';
    const limit = options.outputLimitBytes || 8192;
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-limit); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-limit); });
    child.on('error', (error) => resolve({ code: 127, stdout, stderr: safeMessage(error.message || error) }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    if (options.input) child.stdin.write(options.input);
    child.stdin.end();
    if (options.timeoutMs) setTimeout(() => { if (child.exitCode === null) killTree(child); }, options.timeoutMs).unref?.();
  });
}
function defaultSpawner(command, args, options = {}) {
  const child = spawn(command, args, spawnOptions(options));
  if (!options.detached) child.kill = (signal) => { killTree(child, signal); return true; };
  return child;
}
