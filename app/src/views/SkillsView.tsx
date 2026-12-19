import { Link } from 'react-router-dom';
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon, SyncIcon } from '@primer/octicons-react';
import { Markdown } from '../components/Markdown';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, recent, type HermesSkill, type HermesSkillInventory, type SkillBudget } from '../api';
import { WorkspaceHead } from '../components/ui';
import {
  filterSkills,
  lockedSkillExplanation,
  replaceSkill,
  skillAvailabilityLabel,
  skillControlsReady,
  skillsViewState,
  skillSourceLabel,
  updatedSkillFromResponse,
  type SkillAvailabilityFilter,
} from '../skillsModel';
import { errorText } from '../runtimeHealth';

const FILTERS: { id: SkillAvailabilityFilter; label: string }[] = [
  { id: 'all', label: 'All skills' },
  { id: 'enabled', label: 'Enabled' },
  { id: 'disabled', label: 'Disabled' },
  { id: 'builtin', label: 'Built-in' },
  { id: 'added', label: 'Added' },
];

import { useStore } from '../store';

export function SkillsView({ name, agent }: { name?: string; agent: string }) {
  const readOnly = useStore().state.config?.dryRun && agent !== 'ceo';
  const profile = '/seats/' + encodeURIComponent(agent);
  const base = profile + '/skills';
  const [inventory, setInventory] = useState<HermesSkillInventory | null>(() => recent(() => api.hermesSkills(agent)) ?? null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState<{ name: string; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SkillAvailabilityFilter>('added');
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const request = useRef(0);

  const load = async () => {
    const current = ++request.current;
    setLoading(true);
    try {
      const next = await api.hermesSkills(agent);
      if (current !== request.current) return;
      setInventory(next);
      setError('');
      setActionError(null);
    } catch (e) {
      if (current === request.current) setError(errorText(e));
    } finally {
      if (current === request.current) setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const state = skillsViewState(inventory, error);
  const controlsReady = inventory ? skillControlsReady(inventory) : false;
  const effectiveFilter = controlsReady || (filter !== 'enabled' && filter !== 'disabled') ? filter : 'all';
  const availableFilters = controlsReady ? FILTERS : FILTERS.filter(item => item.id !== 'enabled' && item.id !== 'disabled');
  const visibleSkills = useMemo(() => inventory ? filterSkills(inventory.skills, effectiveFilter, query) : [], [inventory, effectiveFilter, query]);
  const selected = inventory?.skills.find(skill => skill.name === name);

  const toggleSkill = async (skill: HermesSkill, nextEnabled: boolean) => {
    if (!inventory || !controlsReady || skill.locked || pending[skill.name]) return;
    const previous = inventory;
    const optimistic = { ...skill, enabled: nextEnabled };
    setActionError(null);
    setPending(current => ({ ...current, [skill.name]: true }));
    setInventory(current => current ? replaceSkill(current, optimistic) : current);
    try {
      const updated = updatedSkillFromResponse(await api.setHermesSkillEnabled(skill.name, nextEnabled, agent));
      setInventory(current => current ? replaceSkill(current, updated) : current);
    } catch (e) {
      setInventory(previous);
      setActionError({ name: skill.name, message: errorText(e) });
    } finally {
      setPending(current => {
        const { [skill.name]: _done, ...rest } = current;
        return rest;
      });
    }
  };

  if (name) return (
    <div className="page catalog skills-page">
      <Link className="skills-back" to={base}><ChevronLeftIcon /> {agent} · Skills</Link>
      {error && <div role="alert">{error}</div>}
      {state === 'loading' && <div role="status">Loading skill…</div>}
      {state === 'stopped' && <div className="empty">Start the CEO from the CEO seat to read this skill.</div>}
      {(state === 'ready' || state === 'empty') && !selected && <div className="empty">This skill is no longer installed.</div>}
      {selected && (
        <>
          <div className="skill-heading">
            <div>
              <h1 className="h1">{selected.name}</h1>
              <div className="skill-meta">{[skillSourceLabel(selected), selected.category, controlsReady && skillAvailabilityLabel(selected)].filter(Boolean).join(' · ')}</div>
            </div>
            {controlsReady && !selected.locked && (
              <button className="btn btn-ghost" disabled={readOnly || pending[name]} onClick={() => toggleSkill(selected, !selected.enabled)}>
                {pending[name] ? 'Saving…' : selected.enabled ? 'Disable skill' : 'Enable skill'}
              </button>
            )}
          </div>
          {selected.locked && <div className="skill-meta">{lockedSkillExplanation(selected)}</div>}
          {actionError?.name === name && <div role="alert">Change not saved. {actionError.message}</div>}
          <SkillInstructions key={name} name={name} agent={agent} />
        </>
      )}
    </div>
  );

  return (
    <div className="page catalog skills-page">
      <WorkspaceHead title="Skills" lede="Availability applies to this profile. Built-in instructions may be shared." />
      <div className="skills-toolbar">
        <label className="skills-search-wrap">
          <SearchIcon />
          <input className="skills-search" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search skills" aria-label="Search skills" />
        </label>
        <select aria-label="Filter skills" value={effectiveFilter} onChange={e => setFilter(e.target.value as SkillAvailabilityFilter)}>
          {availableFilters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <button className="icon-btn" title="Refresh skills" aria-label="Refresh skills" disabled={loading} onClick={load}><SyncIcon /></button>
      </div>
      {error && <div className="empty" role="alert">Could not load skills. {error}</div>}
      {state === 'loading' && <div role="status">Loading skills…</div>}
      {state === 'stopped' && <div className="empty">Start the CEO from the CEO seat to see installed skills.</div>}
      {state === 'empty' && <div className="empty">No installed skills found.</div>}
      {state === 'ready' && !controlsReady && <div role="status">Skill availability is temporarily unavailable.</div>}
      {state === 'ready' && visibleSkills.length === 0 && (
        <div className="empty">
          {effectiveFilter === 'added' && !query.trim() ? 'No added skills yet.' : 'No skills match this search or filter.'}
          {effectiveFilter !== 'all' && <button className="btn btn-ghost sm" onClick={() => setFilter('all')}>{query.trim() ? 'Search all skills' : 'Show all skills'}</button>}
        </div>
      )}
      {state === 'ready' && (
        <div aria-label="Installed skills" role="list">
          {visibleSkills.map(skill => (
            <div key={skill.name} role="listitem">
              <Link className="skill-row" to={base + '/' + encodeURIComponent(skill.name)}>
                <span className="catalog-copy">
                  <strong>{skill.name}</strong>
                  {skill.description && <small>{skill.description}</small>}
                </span>
                {controlsReady && <span className="skill-meta">{skillAvailabilityLabel(skill)}</span>}
                <ChevronRightIcon />
              </Link>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SkillInstructions({ name, agent }: { name: string; agent: string }) {
  const { state, flash } = useStore();
  const [budget, setBudget] = useState<SkillBudget | null>(null);
  const [editable, setEditable] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    api.hermesSkill(name, agent).then(({ skill, message }) => {
      if (!active) return;
      if (skill?.instructions == null) setError(message || 'The service could not provide instructions for this skill.');
      else {
        setText(skill.instructions);
        setBudget({ characterLimit: skill.characterLimit, metadataChars: skill.metadataChars });
        setEditable(Boolean(skill.editable));
      }
    }).catch(err => { if (active) setError(errorText(err)); });
    return () => { active = false; };
  }, [agent, name, attempt]);

  const used = draft === null ? 0 : Array.from(draft).length + (budget?.metadataChars ?? 0);
  const remaining = (budget?.characterLimit ?? 0) - used;
  const over = remaining < 0;
  async function save() {
    if (saving || over || draft === null || text === null) return;
    setSaving(true);
    setSaveError('');
    try {
      const { skill } = await api.updateSkillInstructions(name, agent, text, draft);
      setText(skill.instructions);
      setBudget({ characterLimit: skill.characterLimit, metadataChars: skill.metadataChars });
      setEditable(skill.editable);
      setDraft(null);
      flash('Skill instructions saved');
    } catch (e) { setSaveError(errorText(e)); }
    finally { setSaving(false); }
  }

  if (draft !== null && budget) return (
    <div className="stack" style={{ gap: 12 }}>
      <label className="field-label" htmlFor="skill-body">SKILL.md instructions</label>
      <div className="file-budget" data-level={over ? 'over' : used >= budget.characterLimit * 0.9 ? 'near' : 'normal'}>
        <progress max={budget.characterLimit} value={used} aria-label="SKILL.md character budget" />
        <span className="field-hint">{used.toLocaleString()} / {budget.characterLimit.toLocaleString()} characters</span>
      </div>
      <div id="skill-budget" className={over ? 'field-hint over' : 'field-hint'} aria-live="polite">
        {over ? 'Over budget by ' + (-remaining).toLocaleString() + ' characters.' : remaining.toLocaleString() + ' characters remaining.'}
        {budget.metadataChars > 0 && ' Includes ' + budget.metadataChars.toLocaleString() + ' characters of metadata.'}
      </div>
      <textarea autoFocus id="skill-body" className="input mono" rows={18} spellCheck={false} value={draft}
        aria-describedby="skill-budget" aria-invalid={over} disabled={saving} onChange={e => setDraft(e.target.value)} />
      {saveError && <div role="alert" className="form-error">{saveError}</div>}
      <div className="folder-actions">
        <button className="btn btn-ghost" disabled={saving} onClick={() => { setDraft(null); setSaveError(''); }}>Cancel</button>
        <button className="btn btn-primary" disabled={saving || over || draft === text || !draft.trim()} onClick={save}>{saving ? 'Saving…' : 'Save instructions'}</button>
      </div>
    </div>
  );

  return (
    <article className="skill-instructions" aria-label="Skill instructions">
      {text !== null && !error && <div style={{ marginBottom: 16 }}>
        {editable && !state.config?.dryRun
          ? <button className="btn btn-ghost" onClick={() => setDraft(text)}>Edit instructions</button>
          : <span className="field-hint">{state.config?.dryRun ? 'Skill instructions are read-only in dry run.' : 'Read-only. Only local skills owned by this profile can be edited.'}</span>}
      </div>}
      {error ? <div role="alert">{error} <button className="btn btn-ghost sm" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>
        : text === null ? <div role="status">Loading instructions…</div>
        : text.trim() ? <Markdown text={text} /> : <div>No instructions provided.</div>}
    </article>
  );
}
