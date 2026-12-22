import { flushSync } from 'react-dom';
import { createDrafts } from './ceoDrafts';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, forgetRecent, recent, type AppConfig, type HermesStatus, type BoardTask, type CeoAttachment, type Pod, type OrganizationInput, type OrganizationState, type Project, type UserInput, type UserState } from './api';
import { createdBoardTask, ceoLiveUpdated, ceoLoadFailed, ceoLoadStarted, ceoLoadSucceeded, ceoSendFailed, ceoSendStarted, ceoSendSucceeded, cleanCeoMessage, emptyCeoState, type CeoState } from './ceoConversation';
import type { LessonPick } from './data';
import { liveTasks, type Resolved } from './model';
import { mergeStatus, START_TIMEOUT_MS, startFailureText, errorText } from './runtimeHealth';
import { paneCeoList, paneTaskView, restoredThread } from './ceoThreads';
import { applyTheme, readTheme, type Theme } from './theme';

export type PaneTab = 'ceo' | 'tasks' | 'inbox' | 'item';
export type PaneTaskView = 'thread' | 'ceo';
export type ModalKind = 'assignment' | 'seat' | 'project' | 'pod';

export interface AppState {
  pane: { open: boolean; tab: PaneTab; item: string | null; taskView: PaneTaskView; ceoList: boolean };
  resolved: Resolved;
  picks: Record<string, LessonPick>;
  seat: string;
  podStopped: boolean;
  ceo: CeoState;
  ceoThread: string;
  projects: Project[];
  pods: Pod[];
  board: BoardTask[];
  org: OrganizationState & { loaded: boolean; error?: string };
  user: UserState & { loaded: boolean; error?: string };
  config: AppConfig | null;
  dryRunDismissed: boolean;
  runtime: { status: HermesStatus | null; error: unknown; checked: boolean; starting: boolean; startError: string };
  modal: ModalKind | null;
  theme: Theme;
  toast: string | null;
}

const STORAGE_KEY = 'waypoint-web';
const BOARD_POLL_MS = 5000;
const PERSISTED = ['pane', 'ceoThread', 'dryRunDismissed'] as const;

function cleanPane(saved: Partial<AppState>): AppState['pane'] {
  const fallback: AppState['pane'] = { open: window.innerWidth >= 1280, tab: 'ceo', item: null, taskView: 'thread', ceoList: true };
  const pane = saved.pane && typeof saved.pane === 'object' ? saved.pane : fallback;
  const tab = pane.tab === 'tasks' || pane.tab === 'inbox' ? pane.tab : fallback.tab;
  return { open: typeof pane.open === 'boolean' ? pane.open : fallback.open, tab, item: null, taskView: paneTaskView(pane.taskView), ceoList: pane.ceoList === undefined ? fallback.ceoList : paneCeoList(pane.ceoList) };
}

function recentRuntime(): AppState['runtime'] {
  const status = recent(() => api.hermesStatus({ freshAuth: true })) ?? recent(api.hermesStatus) ?? null;
  return { status, error: null, checked: Boolean(status), starting: false, startError: '' };
}

function initialState(): AppState {
  let saved: Partial<AppState> = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch {   }
  const ceoThread = restoredThread(saved.ceoThread);
  const pane = cleanPane(saved);
  if (!ceoThread) pane.ceoList = true;
  return {
    pane,
    resolved: {}, picks: {}, seat: '', podStopped: false,
    ceo: emptyCeoState, ceoThread, projects: recent(api.projects)?.projects ?? [], pods: recent(api.pods)?.pods ?? [], board: recent(api.tasks)?.tasks ?? [], org: { loaded: false, configured: false, organization: null }, user: { loaded: false, configured: false, user: null }, runtime: recentRuntime(), config: null, dryRunDismissed: saved.dryRunDismissed === true, modal: null, toast: null, theme: readTheme(window.localStorage),
  };
}

type Update = Partial<AppState> | ((s: AppState) => Partial<AppState>);

function useAppStore() {
  const [drafts] = useState(() => createDrafts(() => localStorage, () => window.waypointDesktop?.flushDrafts?.()));
  useEffect(() => {
    const hide = () => { if (document.hidden) drafts.flush(); };
    window.addEventListener('pagehide', drafts.flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('pagehide', drafts.flush);
      document.removeEventListener('visibilitychange', hide);
      drafts.flush();
    };
  }, [drafts]);
  const [state, setRaw] = useState(initialState);
  const set = useCallback((u: Update) => setRaw(s => ({ ...s, ...(typeof u === 'function' ? u(s) : u) })), []);

  useEffect(() => {
    const out: Record<string, unknown> = {};
    for (const k of PERSISTED) out[k] = state[k];
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(out)); } catch {   }
  }, [state]);

  const toastTimer = useRef<number>();
  const ceoSendingRef = useRef(new Set<string>());
  const failedTurns = useRef(new Map<string, Pick<CeoState, 'failedMessage' | 'failedAttachments' | 'sendError'>>());
  const ceoSendVersionRef = useRef(0);
  const ceoThreadRef = useRef(state.ceoThread);
  ceoThreadRef.current = state.ceoThread;
  const actions = useMemo(() => ({
    set,
    setPane: (p: Partial<AppState['pane']>) => set(s => ({ pane: { ...s.pane, ...p } })),
    resolve: (id: string, v: 'yes' | 'no') => set(s => ({ resolved: { ...s.resolved, [id]: v } })),
    setTheme: (theme: Theme) => {
      const apply = () => { applyTheme(theme); set({ theme }); };
      const doc = document as Document & { startViewTransition?: (update: () => void) => unknown };
      if (doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(() => flushSync(apply));
      else apply();
    },
    openModal: (m: ModalKind) => set({ modal: m }),
    closeModal: () => set({ modal: null }),
    flash: (msg: string) => {
      set({ toast: msg });
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => set({ toast: null }), 2600);
    },
    loadOrganization: async () => {
      try {
        const org = await api.organization();
        if (!org.configured) forgetRecent();
        set({ org: { ...org, loaded: true } });
      } catch (err) {
        set(s => ({ org: { ...s.org, loaded: true, error: errorText(err) } }));
      }
    },
    saveOrganization: async (input: OrganizationInput) => {
      const org = await api.saveOrganization(input);
      set({ org: { ...org, loaded: true } });
      return org;
    },
    loadUser: async () => {
      try { set({ user: { ...(await api.user()), loaded: true } }); }
      catch (err) { set(s => ({ user: { ...s.user, loaded: true, error: errorText(err) } })); }
    },
    saveUser: async (input: UserInput) => {
      const user = await api.saveUser(input);
      set({ user: { ...user, loaded: true } });
      return user;
    },
    loadConfig: async () => {
      try {
        const config = await api.config();
        drafts.setWorkspace(config.dataDir);
        set({ config });
      } catch {   }
    },
    refreshRuntime: async (fresh = false) => {
      try {
        const next = await api.hermesStatus({ freshAuth: fresh });
        set(s => ({ runtime: { ...s.runtime, status: mergeStatus(s.runtime.status, next), error: null, checked: true } }));
        return next;
      } catch (error) {
        set(s => ({ runtime: { ...s.runtime, status: null, error, checked: true } }));
        return null;
      }
    },
    startCeo: async () => {
      set(s => ({ runtime: { ...s.runtime, starting: true, startError: '' } }));
      let timer = 0;
      const timedOut = new Promise<'timeout'>(resolve => { timer = window.setTimeout(() => resolve('timeout'), START_TIMEOUT_MS); });
      try {
        const result = await Promise.race([api.hermesLifecycle('start'), timedOut]);
        if (result === 'timeout') set(s => ({ runtime: { ...s.runtime, startError: startFailureText(null, true) } }));
      } catch (error) {
        set(s => ({ runtime: { ...s.runtime, startError: startFailureText(error, false) } }));
      } finally {
        window.clearTimeout(timer);
        const next = await api.hermesStatus({ freshAuth: true }).catch(() => null);
        set(s => ({ runtime: { ...s.runtime, starting: false, ...(next ? { status: next, error: null, checked: true } : {}) } }));
      }
    },
    loadBoard: async () => {
      try {
        const { tasks } = await api.tasks();
        set(s => JSON.stringify(s.board) === JSON.stringify(tasks) ? {} : { board: tasks });
        return tasks;
      } catch { return null; }
    },
    loadPods: async () => {
      try { set({ pods: (await api.pods()).pods }); } catch {   }
    },
    loadProjects: async () => {
      try { set({ projects: (await api.projects()).projects }); } catch {   }
    },
    loadCeoConversation: async () => {
      const sendVersion = ceoSendVersionRef.current;
      const thread = ceoThreadRef.current;
      if (!thread) return;
      set(s => ({ ceo: ceoLoadStarted(s.ceo) }));
      try {
        const conversation = await api.ceoConversation(thread);
        set(s => ceoSendVersionRef.current === sendVersion && s.ceoThread === thread ? { ceo: ceoLoadSucceeded(s.ceo, conversation) } : {});
      } catch (err) {
        set(s => ceoSendVersionRef.current === sendVersion && s.ceoThread === thread ? { ceo: ceoLoadFailed(s.ceo, errorText(err)) } : {});
      }
    },
    forgetCeoTurn: (thread: string) => failedTurns.current.delete(thread),
    setCeoThread: (thread: string) => {
      if (thread === ceoThreadRef.current) return false;
      ceoThreadRef.current = thread;
      const version = ++ceoSendVersionRef.current;
      if (!thread) {
        set(s => ({ ceoThread: '', ceo: emptyCeoState, pane: { ...s.pane, ceoList: true } }));
        return true;
      }
      set({ ceoThread: thread, ceo: { ...emptyCeoState, ...failedTurns.current.get(thread), loading: true } });
      void api.ceoConversation(thread)
        .then(conversation => set(s => version === ceoSendVersionRef.current && s.ceoThread === thread ? { ceo: ceoLoadSucceeded(s.ceo, conversation) } : {}))
        .catch(err => set(s => version === ceoSendVersionRef.current && s.ceoThread === thread ? { ceo: ceoLoadFailed(s.ceo, errorText(err)) } : {}));
      return true;
    },
    startCeoChat: async (title: string, message: string, projectId: string | null = null, onTaskCreated?: (ref: string) => void) => {
      const chat = await api.saveChat(null, { title, projectId });
      actions.setCeoThread(chat.threadId);
      actions.setPane({ open: true, tab: 'ceo', ceoList: false });
      void actions.sendCeoMessage(message, onTaskCreated);
    },
    sendCeoMessage: async (message: string, onTaskCreated?: (ref: string) => void, attachments: CeoAttachment[] = []) => {
      const text = cleanCeoMessage(message);
      if (!text && !attachments.length) return { ok: false, error: 'Message is empty' };
      const thread = ceoThreadRef.current;
      if (!thread || thread === 'general') return { ok: false, error: 'Choose a conversation first' };
      if (ceoSendingRef.current.has(thread)) return { ok: false, error: 'A CEO message is already sending' };
      failedTurns.current.delete(thread);
      ceoSendingRef.current.add(thread);
      ceoSendVersionRef.current += 1;
      let followed = false;
      const known = onTaskCreated ? api.tasks().then(r => new Set(r.tasks.map(t => t.id))).catch(() => null) : null;
      const followCreated = async () => {
        if (followed || !known) return;
        followed = true;
        const [before, after] = await Promise.all([known, actions.loadBoard()]);
        const created = before && after?.find(t => !before.has(t.id));
        if (created && ceoThreadRef.current === thread) onTaskCreated?.(created.ref || created.id);
        else followed = false;
      };
      const follow = (items: Parameters<typeof createdBoardTask>[0]) => { if (createdBoardTask(items)) void followCreated(); };
      const poll = window.setInterval(() => {
        void api.ceoConversation(thread).then(conversation => {
          follow(conversation.live?.items);
          set(s => s.ceoThread === thread && s.ceo.sending ? { ceo: ceoLiveUpdated(s.ceo, conversation) } : {});
        }).catch(() => undefined);
      }, 1500);
      set(s => ({ ceo: ceoSendStarted(s.ceo, text, attachments) }));
      try {
        const response = await api.sendCeoMessage(text, thread, attachments.map(a => a.id));
        await followCreated();
        void actions.loadBoard();
        void actions.loadProjects();
        void actions.loadPods();
        if (ceoThreadRef.current === thread) ceoSendVersionRef.current += 1;
        set(s => s.ceoThread === thread ? { ceo: ceoSendSucceeded(s.ceo, response) } : {});
        return { ok: true };
      } catch (err) {
        const message = errorText(err);
        if (ceoThreadRef.current === thread) ceoSendVersionRef.current += 1;
        const failure = { failedMessage: text, failedAttachments: attachments, sendError: message };
        failedTurns.current.set(thread, failure);
        set(s => s.ceoThread === thread ? { ceo: { ...ceoSendFailed(s.ceo, message), ...failure } } : {});
        if (ceoThreadRef.current !== thread) actions.flash('A CEO reply failed. Open the conversation to review it.');
        return { ok: false, error: message };
      } finally {
        window.clearInterval(poll);
        ceoSendingRef.current.delete(thread);
      }
    },
  }), [set, drafts]);

  useEffect(() => { void actions.loadOrganization(); void actions.loadUser(); void actions.loadProjects(); void actions.loadPods(); void actions.refreshRuntime(true); void actions.loadConfig(); }, [actions]);
  useEffect(() => {
    const timer = window.setInterval(() => void actions.refreshRuntime(), 15000);
    return () => window.clearInterval(timer);
  }, [actions]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) void actions.loadBoard(); }, BOARD_POLL_MS);
    return () => window.clearInterval(timer);
  }, [actions]);

  const derived = useMemo(() => ({
    tasks: liveTasks(state.resolved),
  }), [state.resolved]);

  return { state, drafts, ...derived, ...actions };
}

type Store = ReturnType<typeof useAppStore>;
const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useAppStore();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

export function useViewport() {
  const [vw, setVw] = useState(window.innerWidth);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vw;
}
