import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, type OrgSeat, type Routine, type RoutineData, type RoutineInput } from '../api';
import { useStore } from '../store';
import './routines.css';

const presets = [
  ['0 9 * * 1-5', 'Weekdays at 9 AM'], ['0 9 * * *', 'Daily at 9 AM'],
  ['0 9 * * 1', 'Mondays at 9 AM'], ['0 * * * *', 'Hourly'],
];
function when(value: string, zone: string) {
  return new Date(value).toLocaleString([], { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
}

function Editor({ routine, seats, cancel, done }: { routine?: Routine; seats: OrgSeat[]; cancel: () => void; done: () => void }) {
  const { state } = useStore();
  const [draft, set] = useState<RoutineInput>(routine || { name: '', instructions: '', owner: 'ceo', project: '', cron: presets[0][0], zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  const [custom, customize] = useState(!presets.some(([value]) => value === draft.cron));
  const [preview, show] = useState<{ next: string[]; summary: string }>();
  const [error, fail] = useState('');
  const [busy, saving] = useState(false);
  const projects = state.projects.filter(p => !p.archived);
  const update = (key: keyof RoutineInput, value: string) => {
    if ((key === 'zone' || key === 'cron') && draft[key] !== value) show(undefined);
    set(d => ({ ...d, [key]: value }));
  };
  useEffect(() => {
    let active = true;
    fail('');
    const timer = setTimeout(() => api.previewRoutine(draft.cron, draft.zone).then(p => { if (active) show(p); }).catch(e => { if (active) fail(e.message); }), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [draft.cron, draft.zone]);
  const valid = projects.some(p => p.id === draft.project) && (draft.owner === 'ceo' || seats.some(s => s.id === draft.owner));
  return <form className="card routine-box" onSubmit={async e => {
    e.preventDefault();
    if (!preview || busy || !valid) return;
    saving(true);
    try { await api.saveRoutine({ ...draft, paused: Boolean(routine?.paused && !routine.proposal) }, routine?.id); done(); }
    catch (err) { fail(String(err)); saving(false); }
  }}>
    <h2>{routine?.proposal ? 'Review CEO proposal' : routine ? 'Edit routine' : 'New routine'}</h2>
    <label className="field">Name<input className="input" required maxLength={120} value={draft.name} onChange={e => update('name', e.target.value)} /></label>
    <label className="field">Instructions<textarea className="input" required rows={3} maxLength={4000} value={draft.instructions} onChange={e => update('instructions', e.target.value)} /></label>
    <div className="routine-grid">
      <label className="field">Owner<select className="input" value={draft.owner} onChange={e => update('owner', e.target.value)}>
        <option value="ceo">CEO</option>
        {draft.owner !== 'ceo' && !seats.some(s => s.id === draft.owner) && <option disabled value={draft.owner}>{draft.owner} unavailable</option>}
        {seats.map(s => <option key={s.id}>{s.id}</option>)}
      </select></label>
      <label className="field">Project<select className="input" required value={draft.project} onChange={e => update('project', e.target.value)}>
        <option value="">Choose an ongoing project</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label className="field">Schedule<select className="input" value={custom ? 'custom' : draft.cron} onChange={e => {
        customize(e.target.value === 'custom');
        if (e.target.value !== 'custom') update('cron', e.target.value);
      }}>{presets.map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="custom">Advanced cron</option></select></label>
      <label className="field">Time zone<input className="input" required value={draft.zone} onChange={e => update('zone', e.target.value)} /></label>
    </div>
    {custom && <label className="field">Cron · minute, hour, day, month, weekday<input className="input mono" required value={draft.cron} onChange={e => update('cron', e.target.value)} /></label>}
    {!projects.length && <Link className="text-link" to="/projects">Create a project first</Link>}
    {preview && <div><strong>{preview.summary}</strong><p className="field-hint">Next three runs · {draft.zone}</p>{preview.next.map(n => <div key={n}>{when(n, draft.zone)}</div>)}</div>}
    {error && <p role="alert">{error}</p>}
    <div className="routine-actions"><button type="button" className="btn btn-ghost" disabled={busy} onClick={cancel}>Cancel</button>
      <button className="btn btn-primary" disabled={busy || !preview || !valid}>{routine?.proposal ? 'Approve routine' : routine ? 'Save changes' : 'Create routine'}</button></div>
  </form>;
}

export function RoutinesView() {
  const { state } = useStore();
  const [search, navigate] = useSearchParams();
  const [data, load] = useState<RoutineData>();
  const [seats, updateSeats] = useState<OrgSeat[]>([]);
  const [error, fail] = useState('');
  const [editing, edit] = useState<Routine | null>();
  const refresh = useCallback(() => {
    api.routines().then(load).catch(e => fail(e.message));
    api.orgSeats().then(s => updateSeats(s.seats)).catch(() => updateSeats([]));
  }, []);
  useEffect(() => { refresh(); const timer = setInterval(refresh, 15000); return () => clearInterval(timer); }, [refresh]);
  const act = async (r: Routine, action: string) => {
    if (action === 'delete' && !window.confirm('Delete this schedule? Past tasks and run history will remain.')) return;
    fail('');
    try { await api.routineAction(r.id, action); refresh(); } catch (e) { fail(String(e)); }
  };
  const selected = data?.routines.find(r => r.id === search.get('id'));
  const filtered = data?.routines.filter(r => Boolean(r.deleted) === search.has('past'));
  return <div className="page routines" style={{ maxWidth: 980, gap: 20 }}>
    <div className="routine-actions"><h1 className="h1">Routines</h1>
      {editing === undefined && !selected && <button className="btn btn-primary" disabled={!data?.available} onClick={() => edit(null)}>New routine</button>}</div>
    {error && <div role="alert">{error}</div>}
    {!data ? <p>Loading schedules…</p> : !data.available ? <p>{data.dryRun ? 'Scheduling is disabled in dry run.' : 'Scheduler unavailable.'}</p> : !state.runtime.status?.runtime.running && <p>Hermes is unavailable. Due runs will be skipped until it returns.</p>}
    {editing !== undefined ? <Editor routine={editing || undefined} seats={seats} cancel={() => edit(undefined)} done={() => { edit(undefined); refresh(); }} /> : <>
      <div className="routine-actions">
        <button className="btn btn-ghost" onClick={() => navigate({})}>All routines</button>
        <button className="btn btn-ghost" onClick={() => navigate({ past: '1' })}>Deleted schedules</button>
      </div>
      {!selected && filtered?.length === 0 && <div className="empty">{search.has('past') ? 'No deleted schedules.' : 'Schedule recurring work for a seat or the CEO. Each run creates a task in an ongoing project.'}</div>}
      {(selected ? [selected] : filtered || []).map(r => <section className="card routine-box" key={r.id}>
        <div className="routine-actions"><h2>{r.name}</h2><strong>{r.deleted ? 'Deleted' : r.proposal ? 'Needs approval' : r.paused ? 'Paused' : 'Scheduled'}</strong></div>
        <p>{r.owner === 'ceo' ? 'CEO' : r.owner + (seats.some(s => s.id === r.owner) ? '' : ' (unavailable)')} · {state.projects.find(p => p.id === r.project)?.name || 'Missing project'}</p>
        <div>{r.summary} · {r.zone}
          {r.next && <p>Next · {when(r.next, r.zone)}</p>}
          <p>Last run · {r.runs[0]?.status || 'No runs yet'}</p>
        </div>
        {selected && <p>{r.instructions}</p>}
        <div className="routine-actions">
          {!selected && <button className="btn btn-ghost" onClick={() => navigate({ id: r.id })}>Run history</button>}
          {!r.deleted && data?.available && <>
            <button className="btn btn-ghost" onClick={() => edit(r)}>{r.proposal ? 'Review proposal' : 'Edit'}</button>
            {!r.proposal && <button className="btn btn-ghost" onClick={() => act(r, r.paused ? 'resume' : 'pause')}>{r.paused ? 'Resume' : 'Pause'}</button>}
            <button className="btn btn-ghost danger" onClick={() => act(r, 'delete')}>{r.proposal ? 'Decline' : 'Delete'}</button>
          </>}
        </div>
        {selected && <><h3>Run history</h3>{!r.runs.length && <p>No runs yet.</p>}{r.runs.map(run => <div className="routine-run" key={run.at}>
          <strong>{run.status}</strong> · {when(run.at, run.zone || r.zone)}
          {run.reason && <p>{run.reason}</p>}
          {run.taskId && <Link className="text-link" to={'/tasks/' + run.taskId}>Open task →</Link>}
        </div>)}</>}
      </section>)}
      <p className="field-hint">Schedules follow the selected time zone. Missed or overlapping runs are skipped.</p>
    </>}
  </div>;
}
