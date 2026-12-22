import { ArchiveIcon, ArrowLeftIcon, ArrowUpIcon, ChevronRightIcon, CommentDiscussionIcon, FilterIcon, FileDirectoryIcon, InboxIcon, PencilIcon, PinIcon, PlusIcon, SearchIcon, TasklistIcon, UnreadIcon, XIcon } from '@primer/octicons-react';
import { ActionMenu } from './ActionMenu';
import { ProjectLabel } from './ProjectAppearance';
import { useEffect, useRef, useState, useSyncExternalStore, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import * as D from '../data';
import { projById, st } from '../model';
import { api, recent, type ChatEdit, type CeoAttachment, type CeoThread } from '../api';
import { NewTaskDialog } from '../views/TasksView';
import { useQueueData } from './TaskFields';
import { discardFiles, AttachmentTray, MessageAttachments, useAttachmentDraft } from './Attachments';
import { needsYou, taskLabel } from '../taskQueueModel';
import { ActivityBlock, ActivityList } from './Activity';
import { TaskRefText } from './TaskRefText';
import { Markdown } from './Markdown';
import { useStore, useViewport, type PaneTab } from '../store';
import { ceoNameOf } from '../orgModel';
import { deleteThreadCopy, isTaskThread, threadAge, threadGroup, threadUnread, threadMeta, visibleTaskThreads } from '../ceoThreads';
import { errorText } from '../runtimeHealth';
import { ConfirmPanel } from './ConfirmPanel';
import { Dot } from './ui';
import { PANE_DOCK_MIN } from './layout';
import { useRuntimeHealth } from './RuntimeBanner';
import { TaskThread, useTaskActions, useTaskDetail } from './TaskThread';

function messageTime(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function UserBubble({ text, meta, attachments = [], children }: { text: string; meta?: string; attachments?: CeoAttachment[]; children?: ReactNode }) {
  return (
    <div className="stack" style={{ alignSelf: 'flex-end', maxWidth: '86%', alignItems: 'flex-end', gap: 4 }}>
      <MessageAttachments attachments={attachments} />
      {text && <div className="bubble-you"><TaskRefText text={text} /></div>}
      {meta && <span style={{ fontSize: 11, color: 'var(--fainter)' }}>{meta}</span>}
      {children}
    </div>
  );
}

function CeoBubble({ text, at, name = 'CEO' }: { text: string; at: string; name?: string }) {
  return (
    <div className="stack" style={{ gap: 6, maxWidth: '94%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--dim)' }}>
        <div className="ceo-mark" /><span className="mono c-text3">{name}</span><span>{messageTime(at)}</span>
      </div>
      <Markdown text={text} className="ceo-text" />
    </div>
  );
}

function useElapsed(since: string | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);
  if (!since) return '';
  const seconds = Math.max(0, Math.round((now - new Date(since).getTime()) / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function threadName(thread: CeoThread | undefined, id: string) {
  if (id === 'general') return 'Previous conversations';
  if (!thread) return isTaskThread(id) ? 'Task thread' : 'Conversation';
  return `${thread.ref ? `${thread.ref} · ` : ''}${thread.title}`;
}

function useCeoThreads(refreshKey: unknown) {
  const [data, setData] = useState<{ threads: CeoThread[]; busyThreadId: string | null }>(() => recent(api.ceoThreads) ?? { threads: [], busyThreadId: null });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    const load = () => api.ceoThreads().then(result => { if (active) setData(result); }).catch(() => undefined);
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [refreshKey, version]);
  return { ...data, reload: () => setVersion(v => v + 1) };
}

function TaskThreadList({ threads, busy, onPick }: { threads: CeoThread[]; busy: string | null; onPick: (id: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const { shown, hidden } = visibleTaskThreads(threads.filter(t => isTaskThread(t.threadId)), showAll);
  return (
    <div className="pane-body thread-list task-pane-list">
      <div className="conversation-bar"><h2>Tasks</h2></div>
      <div className="thread-group">Task conversations</div>
      {!shown.length && !hidden && <div className="empty">No tasks yet. Each new task gets its own thread with the CEO.</div>}
      {shown.map(t => (
        <button key={t.threadId} type="button" className="thread-row" onClick={() => onPick(t.threadId)}>
          <span className="thread-row-title">{(t.working || busy === t.threadId) && <span className="thread-row-busy" title="Working" />}<span className="ellipsis">{threadName(t, t.threadId)}</span></span>
          <ThreadInfo thread={t} />
          <span className="thread-row-meta ellipsis">{threadMeta(t)}</span>
        </button>
      ))}
      {(hidden > 0 || showAll) && <button type="button" className="thread-more" onClick={() => setShowAll(v => !v)}>{showAll ? 'Show recent only' : `Show all (${hidden} more, incl. done)`}</button>}
    </div>
  );
}

function PaneTaskConversation({ id }: { id: string }) {
  const { load, setLoad, activity } = useTaskDetail(id);
  const actions = useTaskActions(load.status === 'ready' ? load.task : null, setLoad);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const task = load.status === 'ready' ? load.task : null;
  const size = task ? `${task.id}:${task.comments.length}:${task.events.length}:${task.runs?.length || 0}:${task.status}:${activity?.items.length || 0}` : '';
  useEffect(() => { pinnedRef.current = true; }, [id]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [size]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  return (
    <div ref={scrollRef} className="pane-body pane-task-thread" onScroll={onScroll} aria-live="polite">
      {load.status === 'loading' && <div className="empty" role="status">Loading conversation…</div>}
      {load.status === 'notfound' && <div className="empty">This task is no longer available.</div>}
      {load.status === 'error' && <div className="empty" role="alert">{load.error}</div>}
      {task && <TaskThread task={task} activity={activity} actions={actions} compact />}
    </div>
  );
}

function TasksTab() {
  const { state, setCeoThread, setPane } = useStore();
  const nav = useNavigate();
  const { threads, busyThreadId } = useCeoThreads(state.ceo.sending);
  const current = state.ceoThread;
  if (!isTaskThread(current)) return <TaskThreadList threads={threads} busy={busyThreadId} onPick={id => { setPane({ taskView: 'thread' }); setCeoThread(id); }} />;
  const thread = threads.find(t => t.threadId === current);
  const view = state.pane.taskView;
  const ceoName = ceoNameOf(state.org.organization);
  return (
    <>
      <div className="thread-head">
        <button type="button" className="thread-back" onClick={() => setCeoThread('')}>← Tasks</button>
        <span className="thread-head-title ellipsis" title={threadName(thread, current)}>{threadName(thread, current)}</span>
        <button type="button" className="icon-btn" title="Open task" onClick={() => nav('/tasks/' + encodeURIComponent(thread?.ref || current))}>↗</button>
      </div>
      <div className="pane-seg" role="tablist" aria-label="Task view">
        <button type="button" role="tab" aria-selected={view === 'thread'} className={'pane-seg-btn' + (view === 'thread' ? ' on' : '')} onClick={() => setPane({ taskView: 'thread' })}>Conversation</button>
        <button type="button" role="tab" aria-selected={view === 'ceo'} className={'pane-seg-btn' + (view === 'ceo' ? ' on' : '')} onClick={() => setPane({ taskView: 'ceo' })}>Ask {ceoName}</button>
      </div>
      {view === 'thread' ? <PaneTaskConversation key={current} id={current} /> : <CeoChat key={current} />}
    </>
  );
}

function useDeleteThread(onDeleted: (id: string) => void) {
  const { state, drafts, setCeoThread, forgetCeoTurn, flash } = useStore();
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ask = (id: string) => { setTarget(id); setError(''); };
  const cancel = () => { setTarget(null); setError(''); };
  const confirm = async () => {
    if (!target) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteCeoThread(target);
      forgetCeoTurn(target);
      discardFiles(target);
      drafts.write(target, '');
      localStorage.removeItem('ceo-seen-' + target);
      localStorage.removeItem('ceo-pin-' + target);
      window.dispatchEvent(new Event('chat-links'));
      if (state.ceoThread === target) setCeoThread('');
      setTarget(null);
      flash('Thread deleted');
      onDeleted(target);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return { target, busy, error, ask, cancel, confirm };
}

function ProjectOptions({ selected }: { selected?: string | null }) {
  const { state } = useStore();
  return <>
    <option value="">No project</option>
    {state.projects.filter(p => !p.archived || p.id === selected).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
  </>;
}

function ChatForm({ chat, onClose, onSave }: { chat: CeoThread; onClose: () => void; onSave: (edit: ChatEdit) => Promise<void> }) {
  const [title, setTitle] = useState(chat.title ?? '');
  const [project, setProject] = useState(chat.projectId ?? '');
  const [saving, setSaving] = useState(false);
  return <form className="chat-options" onSubmit={e => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    void onSave({ ...(title.trim() !== chat.title ? { title: title.trim() } : {}), ...(project !== (chat.projectId ?? '') ? { projectId: project || null } : {}) }).finally(() => setSaving(false));
  }}>
    <label>Title<input className="input" autoFocus aria-label="Conversation title" placeholder="Conversation title" maxLength={120} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label>Project (optional)<select className="input" aria-label="Conversation project" value={project} onChange={e => setProject(e.target.value)}>
      <ProjectOptions selected={chat.projectId} />
    </select></label>
    <div className="chat-line"><button className="btn btn-primary" disabled={saving || !title.trim()}>Save</button>
      <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button></div>
  </form>;
}

function ThreadInfo({ thread, onProject, disabled }: { thread: CeoThread; onProject?: (id: string | null) => void; disabled?: boolean }) {
  const { state } = useStore();
  const project = state.projects.find(p => p.id === thread.projectId);
  const count = thread.taskIds?.length || 0;
  if (!onProject && !project && !count) return null;
  return <span className="thread-row-meta chat-line">
    {onProject ? <label className="thread-project" title={project?.name || 'No project'}>
      <FileDirectoryIcon size={12} />
      <select aria-label="Conversation project" disabled={disabled} value={thread.projectId ?? ''} onChange={e => onProject(e.target.value || null)}>
        <ProjectOptions selected={thread.projectId} />
      </select>
    </label> : project && <ProjectLabel project={project} />}
    {!!count && <span className="chat-line"><TasklistIcon size={12} />{count} task{count === 1 ? '' : 's'}</span>}
  </span>;
}

function CeoThreadList({ onNew }: { onNew: (id: string) => void }) {
  const { state, setCeoThread, setPane, flash } = useStore();
  const { threads, reload } = useCeoThreads(state.ceo.sending);
  const [editing, setEditing] = useState<CeoThread | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [settled, setSettled] = useState(false);
  const [, refresh] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || document.querySelector('dialog[open], [aria-modal=true]') ||
        (e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
      if (search.current) { e.preventDefault(); search.current.focus(); }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const open = (id: string) => {
    const row = threads.find(t => t.threadId === id);
    localStorage.setItem('ceo-seen-' + id, row?.updatedAt || '');
    setCeoThread(id);
    setPane({ ceoList: false });
  };
  const save = async (id: string | null, edit: ChatEdit) => {
    try {
      const chat = await api.saveChat(id, edit);
      window.dispatchEvent(new Event('chat-links'));
      setEditing(null);
      if (!id) { onNew(chat.threadId); open(chat.threadId); }
      else reload();
    } catch (err) { flash(errorText(err)); }
  };
  if (editing) return <div className="pane-body">
    <div className="conversation-bar"><button className="icon-btn" aria-label="Back" onClick={() => setEditing(null)}><ArrowLeftIcon /></button>
      <h2>Edit conversation</h2></div>
    <ChatForm chat={editing} onClose={() => setEditing(null)}
      onSave={edit => save(editing.threadId, edit)} />
  </div>;
  const rows = threads.filter(t => t.threadId === 'general' ? t.messageCount : !isTaskThread(t.threadId) || t.messageCount || t.working)
    .map(t => t.threadId === 'general' ? { ...t, settled: true } : t)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const groups = new Map<string, ReactNode[]>();
  const term = query.trim().toLowerCase();
  for (const t of rows) {
    const id = t.threadId;
    const unread = threadUnread(t, localStorage.getItem('ceo-seen-' + id));
    if (!!t.settled !== settled || (unreadOnly && !unread)) continue;
    const title = threadName(t, id);
    const project = state.projects.find(p => p.id === t.projectId);
    if (term && ![title, project?.name, t.lastText].join(' ').toLowerCase().includes(term)) continue;
    const pinned = !!localStorage.getItem('ceo-pin-' + id);
    const group = term ? 'Search results' : settled ? 'Settled conversations' : threadGroup(t.updatedAt, pinned);
    const items = groups.get(group) || [];
    const named = id.startsWith('chat_');
    items.push(<div key={id} className={'thread-item chat-item' + (state.ceoThread === id ? ' on' : '')}>
      <button type="button" className="thread-row" aria-current={state.ceoThread === id} onClick={() => open(id)}>
        <span className="thread-row-title">
          {unread && <span className="chat-unread" aria-label="Unread" role="img" />}
          <span className="ellipsis">{title}</span>
          <time>{threadAge(t.updatedAt)}</time>
        </span>
        <span className="chat-preview">
          <span className="ellipsis">{t.lastText ? (t.lastRole === 'user' ? 'You: ' : '') + t.lastText : 'No messages yet'}</span>
          {t.working && <span className="chat-status">Working</span>}
        </span>
      </button>
      <ActionMenu label={'Actions for ' + title}>{close => <>
        {!settled && <button role="menuitem" className="user-menu-item" onClick={() => {
          close();
          if (pinned) localStorage.removeItem('ceo-pin-' + id);
          else localStorage.setItem('ceo-pin-' + id, '1');
          refresh(v => v + 1);
        }}><PinIcon />{pinned ? 'Unpin' : 'Pin to top'}</button>}
        {named && <button role="menuitem" className="user-menu-item" disabled={t.working} onClick={() => { close(); setEditing(t); }}><PencilIcon />Edit title and project</button>}
        <button role="menuitem" className="user-menu-item" onClick={() => {
          close();
          localStorage.setItem('ceo-seen-' + id, unread ? t.updatedAt || '' : 'unread');
          refresh(v => v + 1);
        }}><UnreadIcon />{unread ? 'Mark read' : 'Mark unread'}</button>
        {named && <button role="menuitem" className="user-menu-item" disabled={t.working} onClick={() => { close(); void save(id, { settled: !settled }); }}>
          <ArchiveIcon />{settled ? 'Reopen' : 'Settle conversation'}</button>}
      </>}</ActionMenu>
    </div>);
    groups.set(group, items);
  }
  const switchList = () => { setSettled(!settled); setQuery(''); setUnreadOnly(false); };
  return <>
    <div className="conversation-bar">
      {settled && <button className="icon-btn" aria-label="Back to conversations" onClick={switchList}><ArrowLeftIcon /></button>}
      <h2>{settled ? 'Settled' : 'Conversations'}</h2>
      {!settled && <button className="btn btn-ghost sm" disabled={creating} onClick={() => { setCreating(true); void save(null, {}).finally(() => setCreating(false)); }}><PlusIcon /> New chat</button>}
    </div>
    <div className="conversation-tools">
      <label><SearchIcon /><input type="search" ref={search} aria-label="Search conversations" placeholder="Search conversations" value={query} onChange={e => setQuery(e.target.value)} />{!query && <kbd>/</kbd>}</label>
      {!settled && <button className="btn btn-ghost sm" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}><FilterIcon /> Unread</button>}
    </div>
    <div className="pane-body thread-list conversation-list">
      {['Search results', 'Settled conversations', 'Pinned', 'Today', 'Yesterday', 'Earlier'].map(group => groups.has(group) &&
        <section key={group}><div className="thread-group">{group === 'Pinned' && <PinIcon size={13} />}{group}</div>{groups.get(group)}</section>)}
      {!groups.size && <div className="empty">{term ? 'No matching conversations' : unreadOnly ? 'You’re all caught up.' : 'No conversations here yet.'}</div>}
    </div>
    {!settled && <button className="conversation-footer" onClick={switchList}><ArchiveIcon />Settled <span>{rows.filter(t => t.settled).length}</span><ChevronRightIcon /></button>}
  </>;
}

function LinkTasks({ chat, save }: { chat: CeoThread; save: (edit: ChatEdit) => Promise<void> }) {
  const { tasks, seats, reload } = useQueueData();
  const [creating, setCreating] = useState(false);
  const nav = useNavigate();
  return <div className="chat-options">
    {chat.taskIds?.map(id => {
      const task = tasks.find(t => t.id === id);
      return <div key={id} className="chat-line">
        <button className="ref-link ellipsis" onClick={() => nav('/tasks/' + encodeURIComponent(task?.ref || id))}>{task ? taskLabel(task) + ' · ' + task.title : id}</button>
        <button className="thread-back" disabled={chat.working} onClick={() => void save({ removeTask: id })}>Unlink</button>
      </div>;
    })}
    <div className="chat-line">
      <select aria-label="Link existing task" disabled={chat.working} className="input" value="" onChange={e => void save({ addTask: e.target.value })}>
        <option value="" disabled>Link existing task…</option>
        {tasks.filter(t => !chat.taskIds?.includes(t.id) && t.status !== 'archived').map(t => <option key={t.id} value={t.id}>{taskLabel(t)} · {t.title}</option>)}
      </select>
      <button className="btn btn-ghost" disabled={chat.working} onClick={() => setCreating(true)}>+ New task</button>
    </div>
    {creating && <NewTaskDialog tasks={tasks} seats={seats} initialProject={chat.projectId || ''} onClose={() => setCreating(false)}
      onCreated={task => { setCreating(false); void reload(); void save({ addTask: task.id }); }} />}
  </div>;
}

function Conversation({ autoFocus }: { autoFocus: boolean }) {
  const { state, setPane, flash } = useStore();
  const nav = useNavigate();
  const { threads, reload } = useCeoThreads(state.ceo.sending);
  const current = state.ceoThread;
  const chat = threads.find(t => t.threadId === current);
  const named = current.startsWith('chat_');
  const working = state.ceo.sending || !!state.ceo.live || !!chat?.working;
  const [pinned, setPinned] = useState(() => !!localStorage.getItem('ceo-pin-' + current));
  const [panel, setPanel] = useState<'edit' | 'tasks' | null>(null);
  const [saving, setSaving] = useState(false);
  const toList = () => setPane({ ceoList: true });
  const del = useDeleteThread(toList);
  const save = async (edit: ChatEdit) => {
    try {
      setSaving(true);
      await api.saveChat(current, edit);
      window.dispatchEvent(new Event('chat-links'));
      if (panel === 'edit' || edit.settled !== undefined) setPanel(null);
      reload();
    } catch (err) { flash(errorText(err)); }
    finally { setSaving(false); }
  };
  const name = threadName(chat, current);
  return <>
    <div className="thread-head chat-head">
      <button className="thread-back" aria-label="Back to conversations" title="Conversations" onClick={toList}><ArrowLeftIcon /></button>
      <div className="thread-head-title">
        <span className="ellipsis" title={name}>{name}</span>
        {working && <span className="chat-status">Working</span>}
      </div>
      {named && chat && <button className="thread-back" aria-expanded={panel === 'tasks'} onClick={() => setPanel(panel === 'tasks' ? null : 'tasks')} aria-label="Linked tasks" title="Linked tasks"><TasklistIcon /></button>}
      {current !== 'general' && <ActionMenu label="Thread actions">
        {close => <>
          <button role="menuitem" className="user-menu-item" onClick={() => {
            close();
            if (pinned) localStorage.removeItem('ceo-pin-' + current);
            else localStorage.setItem('ceo-pin-' + current, '1');
            setPinned(!pinned);
          }}><PinIcon />{pinned ? 'Unpin' : 'Pin to top'}</button>
          <button role="menuitem" className="user-menu-item" onClick={() => {
            close();
            localStorage.setItem('ceo-seen-' + current, 'unread');
            toList();
          }}><UnreadIcon />Mark unread</button>
          {isTaskThread(current) && <button role="menuitem" className="user-menu-item" onClick={() => { close(); nav('/tasks/' + encodeURIComponent(chat?.ref || current)); }}>Open task</button>}
          {named && chat && <>
            <button role="menuitem" className="user-menu-item" disabled={working} onClick={() => { close(); setPanel('edit'); }}>Edit title and project</button>
            <button role="menuitem" className="user-menu-item" disabled={working} onClick={() => { close(); void save({ settled: !chat.settled }); }}>{chat.settled ? 'Reopen' : 'Settle conversation'}</button>
          </>}
          <button role="menuitem" className="user-menu-item danger" disabled={working} onClick={() => { close(); del.ask(current); }}>Delete thread</button>
        </>}
      </ActionMenu>}
      {chat && <ThreadInfo thread={chat} disabled={working || saving}
        onProject={named && panel !== 'edit' ? projectId => void save({ projectId }) : undefined} />}
    </div>
    {panel === 'edit' && chat && <ChatForm chat={chat} onSave={save} onClose={() => setPanel(null)} />}
    {panel === 'tasks' && chat && <LinkTasks chat={chat} save={save} />}
    {del.target === current && <div className="thread-confirm head"><ConfirmPanel copy={deleteThreadCopy(name, ceoNameOf(state.org.organization))} busy={del.busy} error={del.error} onCancel={del.cancel} onConfirm={() => void del.confirm()} /></div>}
    <CeoChat autoFocus={autoFocus} saving={saving} settled={current === 'general' || chat?.settled} />
    {current === 'general' && <div className="thread-hint">This history is read-only. Start a new chat from Conversations.</div>}
    {named && chat?.settled && <button className="btn btn-ghost" style={{ margin: 14 }} onClick={() => void save({ settled: false })}>Reopen conversation</button>}
  </>;
}

function CeoTab() {
  const { state } = useStore();
  const [created, setCreated] = useState('');
  return state.pane.ceoList || !state.ceoThread ? <CeoThreadList onNew={setCreated} /> : <Conversation key={state.ceoThread} autoFocus={created === state.ceoThread} />;
}

function CeoChat({ settled = false, autoFocus, saving }: { settled?: boolean; autoFocus?: boolean; saving?: boolean }) {
  const { state, drafts, loadCeoConversation, sendCeoMessage, flash } = useStore();
  const nav = useNavigate();
  const health = useRuntimeHealth();
  const id = state.ceoThread;
  const [visibleCount, setVisibleCount] = useState(100);
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(id));
  useEffect(() => drafts.flush, [drafts, id]);
  const files = useAttachmentDraft(id);
  useEffect(() => {
    const last = state.ceo.messages.at(-1);
    const seen = () => {
      if (last?.role === 'ceo' && !document.hidden && state.pane.open) localStorage.setItem('ceo-seen-' + id, last.at);
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [id, state.ceo.messages, state.pane.open]);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadedRef = useRef(false);
  const ceo = state.ceo;
  const ceoName = ceoNameOf(state.org.organization);
  const agentName = ceoName;
  const working = ceo.sending || Boolean(ceo.live);
  const elapsed = useElapsed(working ? ceo.live?.startedAt || null : null);

  useEffect(() => {
    if (loadedRef.current || ceo.messages.length || ceo.sending || ceo.pendingMessage !== null || ceo.failedMessage !== null) return;
    loadedRef.current = true;
    void loadCeoConversation();
  }, [loadCeoConversation, ceo.messages.length, ceo.sending, ceo.pendingMessage, ceo.failedMessage]);

  const resuming = !ceo.sending && Boolean(ceo.live);
  useEffect(() => {
    if (!resuming) return;
    const timer = window.setInterval(() => void loadCeoConversation(), 1500);
    return () => window.clearInterval(timer);
  }, [resuming, loadCeoConversation]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [ceo.messages.length, ceo.loading, ceo.sending, ceo.pendingMessage, ceo.failedMessage, ceo.sendError, ceo.live?.items.length]);

  const blocked = working || saving || settled || ceo.loading;
  const canSend = (Boolean(draft.trim()) || files.ready.length > 0) && !blocked && !files.uploading && !files.failed;
  const send = () => {
    const text = draft.trim();
    if (!canSend) return;
    const attachments = files.ready;
    files.clear();
    void drafts.send(id, () => sendCeoMessage(text, undefined, attachments));
  };
  const onPaste = (e: ReactClipboardEvent) => {
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    files.add(e.clipboardData.files, true);
  };
  const onDrop = (e: ReactDragEvent) => {
    setDragging(false);
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    if (!working) files.add(e.dataTransfer.files);
  };
  const onDragOver = (e: ReactDragEvent) => {
    if (!Array.from(e.dataTransfer.types).includes('Files')) return;
    e.preventDefault();
    if (!dragging) setDragging(true);
  };
  const sendTitle = files.uploading ? 'Waiting for attachments to upload' : files.failed ? 'Remove the attachment that failed to upload' : undefined;
  const refreshConversation = () => { if (!ceo.loading) void loadCeoConversation(); };
  const hasVisibleMessages = ceo.messages.length > 0 || ceo.pendingMessage !== null || ceo.failedMessage !== null;

  return (
    <>
      <div ref={scrollRef} className="pane-body" style={{ padding: '20px 18px', gap: 16 }} aria-live="polite">
        {ceo.loading && !ceo.messages.length && <div className="empty">Loading conversation…</div>}
        {ceo.loadError && (
          <div className="empty" role="alert">
            <div>{ceo.loadError}</div>
            <button className="btn sm btn-ghost" style={{ marginTop: 10 }} onClick={loadCeoConversation}>Retry</button>
          </div>
        )}
        {!ceo.loading && !ceo.loadError && !hasVisibleMessages && (
          <div className="thread-empty">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M7 18H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4zM7 9h10M7 13h6" />
            </svg>
            Start a conversation with {ceoName}
          </div>
        )}
        {ceo.messages.length > visibleCount && <button className="thread-more" onClick={() => setVisibleCount(n => n + 100)}>Show older messages</button>}
        {ceo.messages.slice(-visibleCount).map((m, i) => {
          if (m.role === 'activity') return <ActivityBlock key={`${m.at}-${i}`} items={m.items || []} />;
          if (m.role === 'user') return <UserBubble key={`${m.at}-${i}`} text={m.text || ''} attachments={m.attachments} meta={messageTime(m.at)} />;
          return <CeoBubble key={`${m.at}-${i}`} text={m.text || ''} at={m.at} />;
        })}
        {ceo.pendingMessage !== null && <UserBubble text={ceo.pendingMessage} attachments={ceo.pendingAttachments} meta="Sent" />}
        {ceo.failedMessage !== null && (
          <UserBubble text={ceo.failedMessage} attachments={ceo.failedAttachments} meta="Reply not confirmed">
            <div className="stack" style={{ gap: 6, alignItems: 'flex-end' }}>
              {ceo.sendError && <div role="alert" style={{ fontSize: 11.5, color: 'var(--faint)', textAlign: 'right' }}>{ceo.sendError}</div>}
              {ceo.sendError && !health.ready && <button className="btn sm btn-primary" onClick={() => nav(health.canStart ? '/seats/ceo' : health.cause === 'setup' ? '/settings/connectors' : '/settings')}>{health.canStart ? 'Open CEO seat' : health.cause === 'setup' ? 'Open Connectors' : 'Open Settings'}</button>}
              <button className="btn sm btn-ghost" onClick={refreshConversation} disabled={ceo.loading}>Refresh conversation</button>
            </div>
          </UserBubble>
        )}
        {working && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="working-line">
              <div className="ceo-mark" style={{ animation: 'wp-pulse 1s infinite' }} />
              <span>{agentName} is working{elapsed ? ` · ${elapsed}` : ''}</span>
              {ceo.live?.items.length ? <span className="act-time">{ceo.live.items.length} step{ceo.live.items.length === 1 ? '' : 's'}</span> : null}
            </div>
            {ceo.live?.items.length ? <ActivityList items={ceo.live.items} /> : <div className="act-hint">Waiting for the first step…</div>}
          </div>
        )}
      </div>
      {!settled && <div style={{ padding: '12px 14px 14px', borderTop: '1px solid var(--line)' }}>
        {working && <button className="thread-back" onClick={() => void api.stopChat(id).catch(err => flash(errorText(err)))}>Stop reply</button>}
        <div className={'composer' + (dragging ? ' dragging' : '')} onDragOver={onDragOver} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={onDrop}>
          <AttachmentTray draft={files} />
          <textarea
            autoFocus={autoFocus}
            rows={2}
            value={ceo.sending ? '' : draft}
            placeholder={`Message ${agentName}…`}
            disabled={working}
            onChange={e => drafts.write(id, e.target.value)}
            onPaste={onPaste}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--fainter)' }}>
            <input ref={fileInputRef} type="file" multiple hidden onChange={e => { files.add(e.target.files); e.target.value = ''; }} />
            <button type="button" className="icon-btn composer-attach" title="Attach images or files" aria-label="Attach images or files" disabled={working} onClick={() => fileInputRef.current?.click()}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
            </button>
            <button className="btn btn-primary" style={{ marginLeft: 'auto', padding: '5px 11px', borderRadius: 6, fontSize: 12}} disabled={!canSend} title={sendTitle} aria-label="Send message" onClick={send}><ArrowUpIcon /></button>
          </div>
        </div>
      </div>}
    </>
  );
}

function InboxTab() {
  const { state } = useStore();
  const nav = useNavigate();
  const tasks = needsYou(state.board);
  return (
    <div className="pane-body thread-list task-pane-list">
      <div className="conversation-bar"><h2>Inbox</h2></div>
      <div className="thread-group">Needs your attention</div>
      {!tasks.length && <div className="empty">You're all caught up.</div>}
      {tasks.map(t => (
        <button key={t.id} type="button" className="thread-row" onClick={() => nav('/tasks/' + encodeURIComponent(taskLabel(t)))}>
          <span className="thread-row-title"><span className="ellipsis">{taskLabel(t)} · {t.title}</span></span>
          <span className="thread-row-meta chat-line">{state.projects.filter(p => p.id === t.projectId).map(p => <ProjectLabel key={p.id} project={p} />)}{t.status === 'review' ? 'In review' : 'Blocked'}{t.assignee ? ` · ${t.assignee}` : ''}</span>
        </button>
      ))}
      <button type="button" className="thread-more" onClick={() => nav('/inbox')}>Open inbox →</button>
    </div>
  );
}

function PinnedTask({ id }: { id: string }) {
  const { tasks } = useStore();
  const nav = useNavigate();
  const t = tasks.find(x => x.id === id);
  if (!t) return <div className="pane-body" style={{ padding: '22px 20px' }}><div className="empty">This task is no longer available.</div></div>;
  const s = st(t.st);
  const project = projById(t.p);
  const blockedBy = t.st === 'blocked' || t.st === 'decision' ? t.blockedBy : undefined;
  return (
    <div className="pane-body" style={{ padding: '22px 20px', gap: 18 }}>
      <div className="stack" style={{ gap: 8 }}>
        <div className="eyebrow" style={{ letterSpacing: '.06em' }}>{t.id}{project ? ' · ' + project.name : ''}</div>
        <div style={{ fontSize: 18, fontWeight: 500, letterSpacing: '-0.015em', lineHeight: 1.3 }}>{t.title}</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 12.5, color: 'var(--muted)' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}><Dot status={t.st} /><span style={{ color: 'var(--text)' }}>{s.l}</span></span>
          <span className="mono">{t.owner}</span>
        </div>
      </div>
      <div className="stack" style={{ padding: 14, borderRadius: 10, background: 'var(--surface-3)', border: '1px solid var(--border)', gap: 4 }}>
        <div style={{ fontSize: 11.5, color: 'var(--faint)' }}>Why this matters</div>
        <div style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.55 }}>{t.why}</div>
      </div>
      {blockedBy && <div style={{ fontSize: 12.5, color: 'var(--text-3)', padding: '10px 12px', border: '1px dashed var(--border-6)', borderRadius: 8 }}>{blockedBy}</div>}
      {!!t.runs?.length && (
        <div className="stack" style={{ gap: 6 }}>
          <div style={{ fontSize: 12.5, fontWeight: 500 }}>Runs</div>
          {t.runs.map(rid => {
            const r = D.runs[rid];
            if (!r) return null;
            const rs = st(r.st);
            return (
              <div key={rid} className="pane-card link" style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 10px', borderRadius: 8, fontSize: 12.5, background: 'transparent' }} onClick={() => nav('/runs/' + rid)}>
                <span className="mono">{rid}</span><span style={{ color: rs.c }}>{rs.l}</span><span className="c-fainter" style={{ marginLeft: 'auto' }}>{r.when}</span>
              </div>
            );
          })}
        </div>
      )}
      <button className="btn btn-ghost" style={{ alignSelf: 'flex-start', padding: '7px 12px', color: 'var(--text)' }} onClick={() => nav('/tasks/' + t.id)}>Open full view →</button>
    </div>
  );
}

export function RightPane({ closing = false }: { closing?: boolean }) {
  const { state, setPane, setCeoThread } = useStore();
  const vw = useViewport();
  const { tab, item, ceoList } = state.pane;
  const pane = useRef<HTMLElement>(null);
  const previous = useRef({ tab, ceoList });
  useEffect(() => {
    const last = previous.current;
    previous.current = { tab, ceoList };
    const toggle = document.getElementById('pane-toggle');
    if (closing) {
      if (pane.current?.contains(document.activeElement)) toggle?.focus();
    } else if (document.activeElement === toggle) {
      pane.current?.querySelector<HTMLButtonElement>('.pane-tab.on')?.focus();
    } else if (tab === 'ceo' && last.tab === tab && last.ceoList !== ceoList) {
      if (!ceoList && document.activeElement?.matches('.composer textarea')) return;
      const target = ceoList ? '.thread-row[aria-current=true]' : '.thread-back';
      const button = pane.current?.querySelector<HTMLButtonElement>(target) ?? pane.current?.querySelector<HTMLButtonElement>('.thread-row');
      button?.focus();
    }
  }, [closing, tab, ceoList]);
  const pick = (k: PaneTab) => {
    if (k === tab) return;
    if (k === 'ceo') { if (isTaskThread(state.ceoThread)) setCeoThread(''); setPane({ tab: k }); }
    else if (k === 'tasks' && tab === 'ceo' && isTaskThread(state.ceoThread)) setPane({ tab: k, taskView: 'ceo' });
    else setPane({ tab: k });
  };
  const waiting = needsYou(state.board).length;
  const tabs: [PaneTab, string][] = [['ceo', ceoNameOf(state.org.organization)], ['tasks', 'Tasks'], ['inbox', 'Inbox']];
  if (item) tabs.push(['item', item]);

  return (
    <aside ref={pane} aria-label="Conversations, tasks and inbox" className={'pane' + (vw < PANE_DOCK_MIN ? ' overlay' : '') + (closing ? ' closing' : '')} aria-hidden={closing || undefined}>
      <div className="pane-tabs">
        {tabs.map(([k, label]) => (
          <button key={k} aria-pressed={tab === k} title={label} className={'pane-tab' + (tab === k ? ' on' : '') + (k === 'item' ? ' mono' : '')} onClick={() => pick(k)}>
            {k === 'ceo' ? <CommentDiscussionIcon /> : k === 'tasks' ? <TasklistIcon /> : k === 'inbox' ? <InboxIcon /> : null}
            <span className="ellipsis">{label}</span>{k === 'inbox' && waiting > 0 && <span className="inbox-count">{waiting}</span>}
          </button>
        ))}
        <button className="icon-btn" style={{ marginLeft: 'auto' }} title="Close sidebar" aria-label="Close sidebar" onClick={() => setPane({ open: false })}><XIcon /></button>
      </div>
      {tab === 'ceo' && <CeoTab />}
      {tab === 'tasks' && <TasksTab />}
      {tab === 'inbox' && <InboxTab />}
      {tab === 'item' && item && <PinnedTask id={item} />}
    </aside>
  );
}
