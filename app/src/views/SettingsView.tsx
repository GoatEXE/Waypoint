import { useEffect, useState } from 'react';
import { api } from '../api';
import { SectionLayout } from '../components/SectionLayout';
import { NavIcon } from '../components/NavIcon';
import { settingsSections, type SettingsSection } from '../routes';
import { ConnectorsView } from './ConnectorsView';
import { OrganizationSettings } from './OrganizationSettings';
import { DesktopSettings } from '../components/DesktopSettings';
import { FolderPicker } from '../components/FolderPicker';
import { useStore } from '../store';

function ProjectSettings() {
  const { flash } = useStore();
  const [root, setRoot] = useState('');
  const [draft, setDraft] = useState<string | null>(null);
  const dirty = draft !== null && draft !== root;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.projectRoot().then(r => setRoot(r.root)).catch(e => setError(e.message)); }, []);
  async function save() {
    if (!dirty) return;
    setSaving(true);
    setError('');
    try {
      const saved = await api.setProjectRoot(draft);
      setRoot(saved.root);
      setDraft(null);
      flash('Default folder saved');
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }
  return <>
    <h1 className="h1">Projects</h1>
    <section className="card project-folder" aria-label="Project location">
      <FolderPicker label="Default project folder" value={draft ?? root} disabled={saving || !root}
        onChange={path => { setDraft(path); setError(''); }} />
      <p className="field-hint">Changing this folder only affects new projects.</p>
      {error && <div className="form-error" role="alert">{error}</div>}
      {dirty && <div className="folder-actions">
        <button className="btn btn-ghost" disabled={saving} onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
        <button className="btn btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
      </div>}
    </section>
  </>;
}

export function SettingsView({ section }: { section: SettingsSection }) {
  const desktop = window.location.protocol === 'waypoint:';
  const sections: Partial<typeof settingsSections> = { ...settingsSections };
  if (!desktop) delete sections.desktop;
  const active = !desktop && section === 'desktop' ? 'organization' : section;
  return <SectionLayout title="Settings" icon={<NavIcon name="settings" />} base="/settings"
    sections={sections} active={active}>
    <div hidden={active !== 'organization'}><div className="page"><OrganizationSettings /></div></div>
    <div hidden={active !== 'projects'}><div className="page"><ProjectSettings /></div></div>
    {desktop && <div hidden={active !== 'desktop'}><div className="page"><DesktopSettings /></div></div>}
    {active === 'connectors' && <ConnectorsView />}
  </SectionLayout>;
}
