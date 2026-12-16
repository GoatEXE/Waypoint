export interface HermesStatus {
  home?: string;
  runtime: { state: string; running: boolean; id?: string };
  model: { configured: boolean; provider: string; default: string; base_url?: string; api_mode?: string };
  auth: Record<string, { credentialPresent: boolean; oauthPresent: boolean; apiKeyPresent: boolean; authenticated: boolean; ready: boolean; native?: { checked: boolean; authenticated: boolean; state: string; message: string } }>;
  diagnostics?: { configAvailable: boolean; message: string };
  dashboard?: { enabled: boolean; note?: string };
}

export interface HermesModelOption { id: string; name: string; source?: string; note?: string }
export interface HermesModelProviderCatalog {
  id: string;
  label: string;
  nativeProvider: string;
  default: string;
  api_mode: string;
  source: string;
  models: HermesModelOption[];
}
export interface HermesModelCatalog {
  providers: HermesModelProviderCatalog[];
  diagnostics: { available: boolean; source: string; message: string };
}

export interface HermesLogin {
  id: string;
  provider: string;
  flow: string;
  state: 'pending' | 'cancelling' | 'authorized' | 'failed' | 'cancelled';
  authUrl: string;
  userCode: string;
  requiresCode: boolean;
  startedAt: string;
  updatedAt: string;
  message: string;
}

export type HermesSkillSource = 'builtin' | 'local' | 'hub';
export interface HermesSkill {
  name: string;
  description: string;
  category: string;
  source: HermesSkillSource;
  enabled: boolean;
  locked: boolean;
  waypoint?: boolean;
}
export interface HermesSkillInventory {
  available: boolean;
  runtime: { state: string; running: boolean };
  skills: HermesSkill[];
  counts: { total: number; enabled: number; disabled: number; builtin: number; local: number; hub: number; waypoint?: number; added?: number };
  message?: string;
  checkedAt?: string;
}
export type HermesSkillUpdateResponse = HermesSkill | { skill: HermesSkill };

export interface ActivityItem { kind: 'tool' | 'action'; name: string; detail: string; status: 'running' | 'ok' | 'error' | 'unknown'; durationMs?: number; at?: string }
export interface SeatFeedbackMessage { role: 'user' | 'seat' | 'activity'; text?: string; at: string; items?: ActivityItem[]; rating?: 'up' | 'down' }
export interface SeatFeedbackConversation { seat: string; task: string; messages: SeatFeedbackMessage[]; live: { startedAt: string; message: string; items: ActivityItem[] } | null }
export interface CeoAttachment { id: string; name: string; type: string; size: number }
export interface CeoMessage { role: 'user' | 'ceo' | 'activity'; text?: string; at: string; status?: 'sent' | 'confirmed' | 'outcome_unknown'; items?: ActivityItem[]; attachments?: CeoAttachment[] }
export interface CeoLiveTurn { startedAt: string; message: string; attachments?: CeoAttachment[]; items: ActivityItem[] }
export interface CeoConversation { threadId?: string; sessionId: string | null; messages: CeoMessage[]; live?: CeoLiveTurn | null; busyThreadId?: string | null }
export interface CeoSendResponse extends CeoConversation { reply: string }
export interface ChatEdit { title?: string; projectId?: string | null; settled?: boolean; addTask?: string; removeTask?: string }
export interface CeoThread { working?: boolean; lastRole?: string; projectId?: string | null; settled?: boolean; taskIds?: string[]; threadId: string; title: string; ref: string | null; status: BoardStatus | null; messageCount: number; updatedAt: string | null; lastText: string }

const inflightGets = new Map<string, Promise<unknown>>();
const RECENT_KEY = 'waypoint-recent';
const RECENT_MAX_ENTRIES = 80;
const RECENT_MAX_CHARS = 400_000;
const recentGets = loadRecent();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let peeking = false;
let peekedPath: string | null = null;

function loadRecent(): Map<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return new Map(Array.isArray(saved) ? saved.filter(e => Array.isArray(e) && typeof e[0] === 'string') : []);
  } catch { return new Map(); }
}

function saveRecent() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const entries = [...recentGets].filter(([, v]) => JSON.stringify(v).length < RECENT_MAX_CHARS).slice(-RECENT_MAX_ENTRIES);
      localStorage.setItem(RECENT_KEY, JSON.stringify(entries));
    } catch {   }
  }, 500);
}

function remember(path: string, body: unknown) {
  if (path.startsWith('/hermes/skills/')) return;
  recentGets.delete(path);
  recentGets.set(path, body);
  saveRecent();
}

export function recent<T>(call: () => Promise<T>): T | undefined {
  peeking = true;
  peekedPath = null;
  try { void call().catch(() => undefined); } finally { peeking = false; }
  return peekedPath === null ? undefined : recentGets.get(peekedPath) as T | undefined;
}

export function forgetRecent() {
  recentGets.clear();
  try { localStorage.removeItem(RECENT_KEY); } catch {   }
}

function parseBody(raw: string): unknown {
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return raw; }
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

function responseError(body: unknown, status: number) {
  if (typeof body === 'string' && body.trim()) return body;
  if (body && typeof body === 'object') {
    const record = body as { error?: unknown; message?: unknown };
    if (typeof record.error === 'string') return record.error;
    if (record.error && typeof record.error === 'object' && typeof (record.error as { message?: unknown }).message === 'string') return (record.error as { message: string }).message;
    if (typeof record.message === 'string') return record.message;
  }
  return `Request failed (${status})`;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const method = init?.method || 'GET';
  if (peeking) {
    peekedPath = method === 'GET' ? path : null;
    return new Promise<T>(() => undefined);
  }
  if (method === 'GET' && inflightGets.has(path)) return inflightGets.get(path) as Promise<T>;
  const request = (async () => {
    const res = await fetch(`/api${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    });
    const body = parseBody(await res.text().catch(() => ''));
    if (!res.ok) throw new ApiError(responseError(body, res.status), res.status, body);
    if (method === 'GET' || method === 'PUT' || method === 'PATCH') remember(path, body);
    return body as T;
  })();
  if (method === 'GET') {
    inflightGets.set(path, request);
    request.then(() => inflightGets.delete(path), () => inflightGets.delete(path));
  }
  return request;
}

export const attachmentUrl = (id: string) => `/api/hermes/ceo/attachments/${encodeURIComponent(id)}`;

export interface RoutineInput { name: string; instructions: string; project: string; owner: string; cron: string; zone: string }
export interface Routine extends RoutineInput {
  id: string; summary: string; next: string | null; paused: boolean; deleted?: boolean; proposal?: boolean;
  runs: { at: string; zone?: string; taskId?: string; status: string; reason?: string }[];
}
export interface RoutineData {
  routines: Routine[]; available: boolean; dryRun: boolean;
  alerts: { id: string; routineId: string; name: string; message: string; at: string }[];
}

export interface Artifact { id: string; name: string; type: string; taskId: string; title: string; source: string; seat: string | null; projectId: string | null; date: string | null }

const skillQuery = (seat: string) => seat === 'ceo' ? '' : '?seat=' + encodeURIComponent(seat);

export const api = {
  routines: () => json<RoutineData>('/routines'),
  previewRoutine: (cron: string, zone: string) => json<{ summary: string; next: string[] }>('/routines/preview', { method: 'POST', body: JSON.stringify({ cron, zone }) }),
  saveRoutine: (input: RoutineInput & { paused: boolean }, id?: string) => json<Routine>(id ? '/routines/' + id : '/routines', { method: id ? 'PUT' : 'POST', body: JSON.stringify(input) }),
  routineAction: (id: string, action: string) => json('/routines/' + id, { method: 'POST', body: JSON.stringify({ action }) }),
  artifacts: () => json<{ items: Artifact[] }>('/artifacts'),
  config: () => json<AppConfig>('/config'),
  organization: () => json<OrganizationState>('/organization'),
  user: () => json<UserState>('/user'),
  saveUser: (body: UserInput) => json<UserState>('/user', { method: 'PUT', body: JSON.stringify(body) }),
  userUsage: (tzOffsetMinutes: number) => json<UsageReport>(`/user/usage?tz=${tzOffsetMinutes}`),
  userMemory: () => json<UserMemory>('/user/memory'),
  saveUserMemory: (entries: string[], base: string[]) => json<UserMemory>('/user/memory', { method: 'PUT', body: JSON.stringify({ entries, base }) }),
  saveOrganization: (body: OrganizationInput) => json<OrganizationState>('/organization', { method: 'PUT', body: JSON.stringify(body) }),
  hermesStatus: (options: { freshAuth?: boolean } = {}) => json<HermesStatus>(`/hermes/status${options.freshAuth ? '?nativeAuth=fresh' : ''}`),
  hermesModelCatalog: (provider?: string, options: { refresh?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (provider) params.set('provider', provider);
    if (options.refresh) params.set('refresh', '1');
    const query = params.toString();
    return json<HermesModelCatalog>(`/hermes/model-catalog${query ? `?${query}` : ''}`);
  },
  hermesLifecycle: (action: 'start' | 'stop' | 'status') => json('/hermes/lifecycle', { method: 'POST', body: JSON.stringify({ action }) }),
  saveModel: (body: { provider: string; default: string; base_url?: string; api_mode?: string }) => json<{ saved: true; model: typeof body }>('/hermes/model', { method: 'PUT', body: JSON.stringify(body) }),
  saveApiKey: (provider: string, apiKey: string) => json<{ provider: string; configured: boolean; authMode: string }>(`/hermes/providers/${encodeURIComponent(provider)}/api-key`, { method: 'PUT', body: JSON.stringify({ apiKey }) }),
  startLogin: (provider: string, flow?: string) => json<HermesLogin>(`/hermes/providers/${encodeURIComponent(provider)}/login`, { method: 'POST', body: JSON.stringify({ flow }) }),
  getLogin: (provider: string, id: string) => json<HermesLogin>(`/hermes/providers/${encodeURIComponent(provider)}/login/${encodeURIComponent(id)}`),
  submitLoginCode: (provider: string, id: string, code: string) => json<HermesLogin>(`/hermes/providers/${encodeURIComponent(provider)}/login/${encodeURIComponent(id)}/code`, { method: 'POST', body: JSON.stringify({ code }) }),
  cancelLogin: (provider: string, id: string) => json<HermesLogin>(`/hermes/providers/${encodeURIComponent(provider)}/login/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({}) }),
  hermesSkills: (seat = 'ceo') => json<HermesSkillInventory>('/hermes/skills' + skillQuery(seat)),
  hermesSkill: (name: string, seat = 'ceo') => json<{ skill: (HermesSkill & { instructions?: string | null }) | null; message?: string }>(`/hermes/skills/${encodeURIComponent(name)}${skillQuery(seat)}`),
  setHermesSkillEnabled: (name: string, enabled: boolean, seat = 'ceo') => json<HermesSkillUpdateResponse>(`/hermes/skills/${encodeURIComponent(name)}${skillQuery(seat)}`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
  ceoConversation: (threadId = 'general') => json<CeoConversation>(`/hermes/ceo/conversation?threadId=${encodeURIComponent(threadId)}`),
  ceoThreads: () => json<{ threads: CeoThread[]; busyThreadId: string | null }>('/hermes/ceo/threads'),
  saveChat: (id: string | null, edit: ChatEdit) => json<CeoThread>('/hermes/ceo/threads' + (id ? '/' + encodeURIComponent(id) : ''), { method: id ? 'PATCH' : 'POST', body: JSON.stringify(edit) }),
  stopChat: (id: string) => json<{ stopping: boolean }>('/hermes/ceo/threads/' + encodeURIComponent(id) + '/stop', { method: 'POST', body: '{}' }),
  deleteCeoThread: (threadId: string) => json<{ deleted: true; threadId: string }>(`/hermes/ceo/threads/${encodeURIComponent(threadId)}`, { method: 'DELETE', body: '{}' }),
  sendCeoMessage: (message: string, threadId = 'general', attachments: string[] = []) => json<CeoSendResponse>('/hermes/ceo/messages', { method: 'POST', body: JSON.stringify(attachments.length ? { message, threadId, attachments } : { message, threadId }) }),
  uploadCeoAttachment: (name: string, data: string) => json<CeoAttachment>('/hermes/ceo/attachments', { method: 'POST', body: JSON.stringify({ name, data }) }),
  tasks: () => json<{ tasks: BoardTask[] }>('/tasks'),
  pods: () => json<{ pods: Pod[] }>('/pods'),
  pod: (name: string) => json<Pod & { tasks: BoardTask[] }>(`/pods/${encodeURIComponent(name)}`),
  podConversation: (name: string) => json<{ pod: string; entries: PodEntry[] }>(`/pods/${encodeURIComponent(name)}/conversation`),
  createPod: (body: { name: string; purpose?: string; seats: string[]; durable?: boolean; lead?: string }) => json<Pod>('/pods', { method: 'POST', body: JSON.stringify(body) }),
  setPodLead: (name: string, lead: string | null) => json<Pod>(`/pods/${encodeURIComponent(name)}`, { method: 'PATCH', body: JSON.stringify({ lead }) }),
  reviewLearning: (name: string) => json<Pod>(`/pods/${encodeURIComponent(name)}/learning`, { method: 'POST', body: '{}' }),
  decideLearning: (name: string, id: string, decision: 'apply' | 'drop') => json<Pod>(`/pods/${encodeURIComponent(name)}/learning/${id}`, { method: 'POST', body: JSON.stringify({ decision }) }),
  closePod: (name: string) => json<Pod>(`/pods/${encodeURIComponent(name)}/close`, { method: 'POST', body: '{}' }),
  orgSeats: () => json<{ seats: OrgSeat[] }>('/org/seats'),
  board: () => json<BoardState>('/board'),
  boardMeeting: (id: string) => json<BoardMeeting>(`/board/meetings/${encodeURIComponent(id)}`),
  conveneBoard: (topic: string) => json<BoardMeeting>('/board/meetings', { method: 'POST', body: JSON.stringify({ topic }) }),
  hireSeat: (body: { id: string; description: string; cloneFrom?: string }) => json<{ seat: OrgSeat }>('/org/seats', { method: 'POST', body: JSON.stringify(body) }),
  hermesPortal: () => json<HermesPortalStatus>('/hermes-portal'),
  openHermesPortal: (target: string) => json<HermesPortalStatus & { url: string }>('/hermes-portal', { method: 'POST', body: JSON.stringify({ target }) }),
  closeHermesPortal: () => json<HermesPortalStatus>('/hermes-portal', { method: 'DELETE', body: '{}' }),
  devStatus: (refresh = false) => json<DevStatus>(`/dev${refresh ? '?refresh=1' : ''}`).then(s => ({ ...s, commits: s.commits || [], blockers: s.blockers || [] })),
  setDevMode: (enabled: boolean) => json<DevStatus>('/dev', { method: 'PUT', body: JSON.stringify({ enabled }) }).then(s => ({ ...s, commits: s.commits || [], blockers: s.blockers || [] })),
  requestUpdate: () => json<{ requested: true; from: string; requestedAt: string }>('/dev/update', { method: 'POST', body: '{}' }),
  startPreview: (pr: number) => json<DevPreview>('/dev/previews', { method: 'POST', body: JSON.stringify({ pr }) }),
  stopPreview: () => json<{ stopped: true }>('/dev/previews', { method: 'DELETE', body: '{}' }),
  seatProfile: (seat: string) => json<SeatProfile>(`/org/seats/${encodeURIComponent(seat)}`),
  updateSeatProfile: (seat: string, patch: Partial<Omit<SeatProfile, 'id'>>) => json<SeatProfile>(`/org/seats/${encodeURIComponent(seat)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  seatFeedback: (seat: string, task: string) => json<SeatFeedbackConversation>(`/seats/${encodeURIComponent(seat)}/feedback?task=${encodeURIComponent(task)}`),
  sendSeatFeedback: (seat: string, task: string, message: string, rating?: 'up' | 'down' | null) => json<SeatFeedbackConversation>(`/seats/${encodeURIComponent(seat)}/feedback`, { method: 'POST', body: JSON.stringify({ task, message, ...(rating ? { rating } : {}) }) }),
  task: (ref: string) => json<BoardTaskDetail>(`/tasks/${encodeURIComponent(ref)}`),
  taskActivity: (ref: string) => json<TaskActivity>(`/tasks/${encodeURIComponent(ref)}/activity`),
  createTask: (body: { title: string; body?: string; assignee?: string | null; parents?: string[]; board?: string; project: string }) => json<BoardTaskDetail>('/tasks', { method: 'POST', body: JSON.stringify(body) }),
  commentTask: (ref: string, text: string) => json<BoardTaskDetail>(`/tasks/${encodeURIComponent(ref)}/comments`, { method: 'POST', body: JSON.stringify({ text }) }),
  taskAction: (ref: string, body: { action: 'complete' | 'archive' | 'block' | 'unblock' | 'assign' | 'project'; assignee?: string | null; project?: string; reason?: string; summary?: string; pr?: string }) => json<BoardTaskDetail>(`/tasks/${encodeURIComponent(ref)}/actions`, { method: 'POST', body: JSON.stringify(body) }),
  projectRoot: () => json<{ root: string }>('/project-root'),
  setProjectRoot: (root: string) => json<{ root: string }>('/project-root', { method: 'PUT', body: JSON.stringify({ root }) }),
  projects: () => json<{ projects: Project[] }>('/projects'),
  updateProject: (id: string, body: Partial<Pick<Project, 'name' | 'archived' | 'purpose' | 'repo'>>) => json<Project>(`/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteProject: (id: string) => json<{ deleted: true; projectId: string }>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE', body: '{}' }),
  githubStatus: (fresh = false) => json<GitHubStatus>(`/github${fresh ? '?fresh=1' : ''}`),
  githubManifest: (origin: string, owner: string) => json<{ state: string; url: string; manifest: object }>('/github/manifest', { method: 'POST', body: JSON.stringify({ origin, owner }) }),
  githubComplete: (code: string, state: string) => json<GitHubStatus>('/github/complete', { method: 'POST', body: JSON.stringify({ code, state }) }),
  githubDisconnect: () => json<{ connected: false }>('/github', { method: 'DELETE', body: '{}' }),
  createProject: (body: { name: string; directory?: string; purpose?: string; repo?: string | null }) => json<Project>('/projects', { method: 'POST', body: JSON.stringify(body) }),
};

export interface Organization { name: string; key: string; ceoName: string; logo: string | null; createdAt: string; updatedAt: string }
export interface OrganizationState { configured: boolean; organization: Organization | null }
export interface UserProfile { name: string; about: string; seed: { state: 'pending' | 'done' | 'failed'; at?: string; error?: string }; createdAt: string; updatedAt: string }
export interface UserState { configured: boolean; user: UserProfile | null }
export type UserInput = Partial<Pick<UserProfile, 'name' | 'about'>>
export interface UsageDay { day: number; tasks: number; sessions: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; costSessions: number; costUnknown: number; agents: Record<string, number> }
export interface UsageReport { available: boolean; days: UsageDay[]; agents: string[]; billing: { apiKey: boolean; subscription: boolean; providers: string[] }; unreadable: string[] }
export interface UserMemory { available: boolean; entries: string[]; used: number; limit: number; enabled: boolean }
export type OrganizationInput = Partial<Pick<Organization, 'name' | 'key' | 'ceoName' | 'logo'>>
export interface AppConfig { dryRun: boolean; serviceName?: string; hermes?: { home?: string } }
export type BoardStatus = 'triage' | 'todo' | 'ready' | 'running' | 'blocked' | 'review' | 'done' | 'archived';
export interface BoardTask {
  id: string;
  board: string;
  number: number | null;
  ref: string | null;
  title: string;
  body: string;
  status: BoardStatus;
  assignee: string | null;
  createdBy: string | null;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  lastError: string | null;
  projectId?: string | null;
}
export interface BoardTaskLink { id: string; ref: string | null; title: string; status: BoardStatus | null; assignee: string | null }
export interface BoardComment { author: string; body: string; at: string | null }
export interface BoardEvent { kind: string; at: string | null; runId: number | null; detail: string }
export type WorkerActivityItem = { kind: 'tool'; icon: string; name: string; detail: string; duration: string } | { kind: 'thought'; detail: string };
export interface TaskActivity { id: string; items: WorkerActivityItem[]; finished: boolean; runs?: { items: WorkerActivityItem[]; finished: boolean }[] }
export interface TaskRun { id: number; profile: string | null; status: string | null; outcome: string | null; startedAt: string | null; endedAt: string | null; summary: string }
export interface BoardTaskDetail extends BoardTask {
  latestSummary: string;
  pullRequest?: string | null;
  prRepo?: string | null;
  prLinked?: string | null;
  runs?: TaskRun[];
  parents: BoardTaskLink[];
  children: BoardTaskLink[];
  comments: BoardComment[];
  events: BoardEvent[];
}
export interface Project { id: string; name: string; directory?: string; purpose?: string; repo?: string | null; archived?: boolean; git?: boolean; createdAt: string; updatedAt: string }
export interface GitHubStatus { connected: boolean; app: { appId: number; slug: string; name: string; htmlUrl: string; owner: string | null } | null; installUrl: string | null; installations: { id: number; account: string; selection: string; repos: string[] }[]; error?: string | null }
export interface PodSeat { id: string; from: string; description: string }
export interface LearningItem { id: string; seat: string; from: string; kind: 'skill' | 'memory'; path: string; change: 'added' | 'modified'; text: string; decision: 'apply' | 'drop' | null }
export interface Pod { name: string; slug: string; purpose: string; durable: boolean; status: 'active' | 'closed'; seats: PodSeat[]; lead?: string | null; createdAt: string; closedAt: string | null; seatsRemoved?: boolean; learning?: { computedAt: string; reviewedAt?: string; items: LearningItem[] } }
export const pendingLearning = (pod: Pod) => (pod.learning?.items || []).filter(item => !item.decision).length;
export interface PodEntry { at: string; kind: 'task' | 'comment' | 'review_requested' | 'completed' | 'blocked'; author: string | null; to?: string | null; text: string; ref: string | null; title: string }
export interface DevPreview { pr: number; state: 'starting' | 'running' | 'needs-service' | 'failed' | 'stopped'; url: string | null; files: string[]; error: string | null; sha: string | null }
export interface DevStatus { enabled: boolean; launcher: boolean; repo?: string | null; branch?: string; head?: string; dirty?: boolean; commits: { sha: string; subject: string }[]; behind?: number; canUpdate?: boolean; blockers: string[]; fetchError?: string | null; lastUpdate?: { ok: boolean; at: string; from: string; to: string; error?: string } | null; preview?: DevPreview | null }
export interface SeatProfile { id: string; description: string; board?: boolean; soul: string; memory: string; user: string; model: { provider: string; default: string } }
export interface OrgSeat { id: string; description: string; model: string; provider: string; board?: boolean }
export type BoardMeetingStatus = 'running' | 'done' | 'failed' | 'interrupted';
export interface BoardMessage { role: 'user' | 'seat' | 'ceo'; seat?: string; round?: number; text: string; at: string; pass?: boolean; failed?: boolean; error?: string; items?: ActivityItem[] }
export interface BoardMeetingSummary { id: string; topic: string; status: BoardMeetingStatus; startedBy: 'user' | 'ceo'; members: string[]; createdAt: string; updatedAt: string; outcome: string }
export interface BoardMeeting extends Omit<BoardMeetingSummary, 'outcome'> { messages: BoardMessage[]; error?: string; live: { speaker: string; round: number; startedAt: string; items: ActivityItem[] } | null }
export interface BoardState { members: string[]; meetings: BoardMeetingSummary[]; current: string | null }
export interface HermesPortalStatus { open: boolean; target: string | null; url: string | null; openedAt: string | null }
