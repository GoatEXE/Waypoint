import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, pendingLearning, recent, type BoardTask, type BoardTaskDetail, type RoutineData } from '../api';
import { ConfirmPanel } from '../components/ConfirmPanel';
import { TaskRefText } from '../components/TaskRefText';
import { PullRequestPreview } from '../components/PullRequestPreview';
import { PrPicker } from '../components/PrPicker';
import { needsPrLink, prNeededFrom, type PrNeeded } from '../prLinkModel';
import { confirmCopy, inboxPrimary } from '../taskActionsModel';
import { needsYou, taskLabel } from '../taskQueueModel';
import { WorkspaceHead } from '../components/ui';
import { useStore } from '../store';
import { errorText } from '../runtimeHealth';

function InboxItem({ task, onDone }: { task: BoardTask; onDone: () => Promise<void> }) {
  const nav = useNavigate();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [prNeeded, setPrNeeded] = useState<PrNeeded | null>(null);
  const ref = taskLabel(task);
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await action(); setPrNeeded(null); await onDone(); }
    catch (cause) {
      const need = prNeededFrom(cause);
      if (need) setPrNeeded(need);
      else setError(errorText(cause));
      setBusy(false);
    }
  };
  const approve = (pr?: string) => act(() => api.taskAction(ref, { action: 'complete', summary: 'Approved by the user.', ...(pr ? { pr } : {}) }));
  const seat = task.assignee || 'the seat';
  const review = task.status === 'review';
  const [detail, setDetail] = useState<BoardTaskDetail | null>(null);
  const taskKey = JSON.stringify(task);
  useEffect(() => { api.task(ref).then(setDetail).catch(() => setDetail(null)); }, [ref, taskKey]);
  const handoff = review ? detail?.latestSummary : [...(detail?.events || [])].reverse().find(e => e.kind === 'blocked')?.detail;
  const next = (detail?.children || []).filter(c => c.status === 'todo' || c.status === 'triage');
  return (
    <div className="row stack" style={{ gap: 10, padding: '14px 18px' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <button type="button" className="ref-link task-ref" onClick={() => nav('/tasks/' + encodeURIComponent(ref))}>{ref}</button>
        <strong style={{ fontWeight: 500 }}>{task.title}</strong>
        <span className="task-pill" style={{ marginLeft: 'auto' }}>{review ? 'In review' : 'Blocked'}</span>
      </div>
      {handoff && <div className="inbox-handoff"><TaskRefText text={handoff} /></div>}
      {review && detail?.pullRequest && <PullRequestPreview url={detail.pullRequest} />}
      {detail && needsPrLink(detail) && !prNeeded && <div role="status" style={{ fontSize: 12.5, color: 'var(--muted)' }}>{seat} hasn't linked a pull request for {detail.prRepo}. Approving will ask you to pick or paste it.</div>}
      {review && next.length > 0 && (
        <div className="stack" style={{ gap: 4, fontSize: 12.5 }}>
          <span style={{ color: 'var(--faint)' }}>On approval</span>
          {next.map(c => (
            <span key={c.id}><button type="button" className="ref-link" onClick={() => nav('/tasks/' + encodeURIComponent(c.ref || c.id))}>{c.ref || c.id}</button> {c.title}{c.assignee ? <span style={{ color: 'var(--muted)' }}> · {c.assignee}</span> : null}</span>
          ))}
        </div>
      )}
      {prNeeded ? (
        <PrPicker need={prNeeded} busy={busy} onCancel={() => setPrNeeded(null)} onApprove={pr => void approve(pr)} />
      ) : writing ? (
        <div className="stack" style={{ gap: 8 }}>
          <textarea className="input" rows={3} autoFocus value={text} maxLength={2000} disabled={busy} placeholder={review ? `What should ${seat} change?` : `Answer ${seat}`} onChange={e => setText(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost sm" disabled={busy} onClick={() => { setWriting(false); setText(''); }}>Cancel</button>
            <button className="btn btn-primary sm" disabled={busy || !text.trim()} onClick={() => void act(() => api.commentTask(ref, text.trim()))}>{busy ? 'Sending…' : `Send to ${seat}`}</button>
          </div>
        </div>
      ) : confirming ? (
        <ConfirmPanel copy={confirmCopy('complete', { ref, status: task.status, assignee: task.assignee })} busy={busy} error={error}
          onCancel={() => { setConfirming(false); setError(''); }} onConfirm={() => void act(() => api.taskAction(ref, { action: 'complete' }))} />
      ) : inboxPrimary(task.status) === 'approve' ? (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost sm" disabled={busy} onClick={() => setWriting(true)}>Request changes</button>
          <button className="btn btn-primary sm" disabled={busy} onClick={() => void approve()}>Approve</button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost sm" disabled={busy} onClick={() => setConfirming(true)}>Mark done</button>
          <button className="btn btn-primary sm" disabled={busy} onClick={() => setWriting(true)}>Reply</button>
        </div>
      )}
      {error && !confirming && <div role="alert" style={{ fontSize: 12.5, color: 'var(--text)' }}>{error}</div>}
    </div>
  );
}

export function MessageInboxView() {
  const { state, loadBoard, loadPods } = useStore();
  const nav = useNavigate();
  const tasks = needsYou(state.board);
  const [alerts, setAlerts] = useState<RoutineData['alerts']>([]);
  const learning = state.pods.filter(pod => pendingLearning(pod) > 0);
  const [loading, setLoading] = useState(() => !recent(api.tasks));
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    void loadPods();
    void api.routines().then(data => setAlerts(data.alerts)).catch(() => {});
    setError((await loadBoard()) ? '' : 'Could not load the task board.');
    setLoading(false);
  }, [loadBoard, loadPods]);
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 15000); return () => window.clearInterval(timer); }, [refresh]);

  return (
    <div className="page" style={{ maxWidth: 820, gap: 24 }}>
      <WorkspaceHead title="Inbox" />
      {alerts.map(a => <section className="card routine-box" key={a.id}>
        <strong>{a.name}</strong><p>{a.message}</p>
        <div className="routine-actions">
          <button className="btn btn-ghost" onClick={() => nav('/routines?id=' + a.routineId)}>View routine</button>
          <button className="btn btn-ghost" onClick={() => api.routineAction(a.id, 'dismiss').then(refresh).catch(e => setError(e.message))}>Dismiss</button>
        </div>
      </section>)}
      {error && <div role="alert">{error}</div>}
      {loading && <div role="status" className="empty">Loading…</div>}
      {!loading && !error && !alerts.length && !tasks.length && !learning.length && <div className="empty">You're all caught up.</div>}
      {tasks.length > 0 && (
        <section className="stack" style={{ gap: 10 }}>
          <div className="section-title">Needs you <span className="task-count">{tasks.length}</span></div>
          {tasks.map(task => <InboxItem key={task.id} task={task} onDone={refresh} />)}
        </section>
      )}
      {learning.length > 0 && (
        <section className="stack" style={{ gap: 10 }}>
          <div className="section-title">Learning to review <span className="task-count">{learning.length}</span></div>
          {learning.map(pod => (
            <button key={pod.name} type="button" className="row link" style={{ display: 'flex', gap: 10, alignItems: 'baseline', padding: '14px 18px', border: 0, textAlign: 'left', color: 'inherit', font: 'inherit' }} onClick={() => nav('/pods/' + pod.name)}>
              <span>What pod <span className="mono">{pod.name}</span> learned</span>
              <span style={{ color: 'var(--muted)', fontSize: 12.5 }}>{pendingLearning(pod)} to decide</span>
              <span style={{ marginLeft: 'auto', color: 'var(--quiet)' }}>→</span>
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
