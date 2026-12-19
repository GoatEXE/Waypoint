import { useEffect, useState } from 'react';
import { api, recent, type HermesModelCatalog, type AgentFile, type SeatProfile } from '../api';
import { PROVIDERS, connectedProviders } from '../providerConfig';
import { errorText } from '../runtimeHealth';
import { sectionEdits } from '../seatDraft';
import type { SeatSection } from '../routes';
import { useStore } from '../store';

type Draft = Omit<SeatProfile, 'id'>;

const files: Record<AgentFile, string> = {
  soul: 'Identity, voice, principles, and standing instructions.',
  memory: 'Durable notes and lessons this seat remembers across sessions.',
  user: 'Your preferences and the context this seat remembers about you.',
  agents: 'Operating instructions stored in this profile’s AGENTS.md file.',
};

export function SeatProfileEditor({ id, section }: { id: string; section: SeatSection }) {
  const [file, setFile] = useState<AgentFile>('soul');
  const { state, flash } = useStore();
  const [saved, setSaved] = useState<Draft | null>(() => recent(() => api.seatProfile(id)) ?? null);
  const [draft, setDraft] = useState<Draft | null>(saved);
  const [catalog, setCatalog] = useState<HermesModelCatalog | null>(() => recent(() => api.hermesModelCatalog()) ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const shown = recent(() => api.seatProfile(id)) ?? null;
    setSaved(shown); setDraft(shown); setError('');
    api.seatProfile(id).then(p => { if (active) { setSaved(p); setDraft(d => d === shown ? p : d); } }).catch(e => { if (active && !shown) setError(errorText(e)); });
    if (id !== 'ceo') api.hermesModelCatalog().then(c => { if (active) setCatalog(c); }).catch(() => undefined);
    return () => { active = false; };
  }, [id]);

  if (section === 'skills' || (id === 'ceo' && section !== 'instructions')) return null;
  if (!draft || !saved) return error ? <div role="alert" className="form-error">{error}</div> : <div className="empty" role="status">Loading profile…</div>;
  const { patch, otherEdits } = sectionEdits(saved, draft, section, file);
  const limit = saved.limits[file];
  const used = Array.from(draft[file]).length;
  const over = section === 'instructions' && used > limit;
  const readOnly = id === 'ceo' || Boolean(state.config?.dryRun);
  const dirty = Object.keys(patch).length > 0;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(d => d && { ...d, [key]: value });
  const models = catalog?.providers.find(p => p.id === draft.model.provider)?.models.map(m => m.id) || [];
  const providers = connectedProviders(state.runtime.status, saved.model.provider);
  const modelOptions = draft.model.default && !models.includes(draft.model.default) ? [draft.model.default, ...models] : models;
  const save = async () => {
    setBusy(true); setError('');
    try { const next = await api.updateSeatProfile(id, patch); setSaved(next); setDraft({ ...next, ...otherEdits }); flash(`Saved ${id}`); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <section className="card stack" style={{ padding: 16, gap: 16 }} aria-label="Seat profile">
      {section === 'overview' && <>
        <label className="field"><span className="field-label">Description</span>
          <span className="field-hint">What this seat does. The CEO uses it to pick who gets a task.</span>
          <textarea className="input" rows={2} value={draft.description} maxLength={200} disabled={state.config?.dryRun || busy} onChange={e => set('description', e.target.value)} />
        </label>
        <label className="board-toggle">
          <input type="checkbox" checked={Boolean(draft.board)} disabled={state.config?.dryRun || busy} onChange={e => set('board', e.target.checked)} />
          <span><span className="field-label">Board member</span><span className="field-hint">Takes part in board meetings, where leadership weighs in on big decisions.</span></span>
        </label>
      </>}
      {section === 'model' && <div className="task-field-grid">
          <label className="field"><span className="field-label">Provider</span>
            <select className="input" value={draft.model.provider} disabled={state.config?.dryRun || busy} onChange={e => {
              const provider = e.target.value;
              const fallback = catalog?.providers.find(p => p.id === provider)?.default || '';
              set('model', { provider, default: fallback });
            }}>
              {!PROVIDERS.some(p => p.id === draft.model.provider) && <option value={draft.model.provider}>{draft.model.provider || 'Not set'}</option>}
              {providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {!providers.some(p => p.id !== saved.model.provider) && <span className="field-hint">Connect another provider in Settings → Connectors to switch.</span>}
          </label>
          <label className="field"><span className="field-label">Model</span>
            <select className="input mono" value={draft.model.default} disabled={state.config?.dryRun || busy || !modelOptions.length} onChange={e => set('model', { ...draft.model, default: e.target.value })}>
              {!modelOptions.length && <option value={draft.model.default}>{draft.model.default || 'Loading models…'}</option>}
              {modelOptions.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
      </div>}
      {section === 'instructions' && <>
        <div className="agent-files" role="group" aria-label="Agent files">
          {(Object.keys(files) as AgentFile[]).map(key => <button type="button" key={key} aria-pressed={key === file}
            onClick={() => { setFile(key); setError(''); }}>
            {key.toUpperCase()}.md{draft[key] !== saved[key] && <span aria-label="Unsaved changes"> •</span>}
          </button>)}
        </div>
        <div className="field-hint">{files[file]}</div>
        <div className="file-budget">
          <progress max={limit} value={used} aria-label="Character budget" />
          <span className={over ? 'field-hint over' : 'field-hint'}>{used.toLocaleString()} / {limit.toLocaleString()} characters</span>
        </div>
        <textarea key={file} className="input mono" aria-label={file.toUpperCase() + '.md'} rows={16} spellCheck={false}
          value={draft[file]} readOnly={readOnly || busy} aria-invalid={over} onChange={e => set(file, e.target.value)}
          placeholder="No instructions saved in this file." />
        {over && <span className="field-hint over" role="alert">Over budget by {(used - limit).toLocaleString()} characters.</span>}
        {readOnly && <span className="field-hint">{id === 'ceo' ? 'CEO files are read-only here.' : 'Files are read-only in dry run.'}</span>}
      </>}
      {error && <div role="alert" className="form-error">{error}</div>}
      {!readOnly && <div style={{ display: 'flex', gap: 8, position: 'sticky', bottom: 0, paddingTop: 8, background: 'var(--surface)' }}>
        <button className="btn btn-primary" disabled={over || !dirty || busy || (section === 'overview' && !draft.description.trim())} onClick={() => void save()}>{busy ? 'Saving…' : 'Save changes'}</button>
        {dirty && <button className="btn btn-ghost" disabled={state.config?.dryRun || busy} onClick={() => setDraft({ ...saved, ...otherEdits })}>Discard</button>}
      </div>}
    </section>
  );
}
