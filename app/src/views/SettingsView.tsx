import { useEffect, useState } from 'react';
import { api } from '../api';
import { WorkspaceHead } from '../components/ui';
import { OrganizationSettings } from './OrganizationSettings';
import { DesktopSettings } from '../components/DesktopSettings';
import { FolderPicker } from '../components/FolderPicker';
import { useStore } from '../store';

function ProjectSettings() {
  const { flash } = useStore();
  const [root, setRoot] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.projectRoot().then(r => setRoot(r.root)).catch(e => setError(e.message)); }, []);
  async function save() {
    setSaving(true);
    setError('');
    try {
      const saved = await api.setProjectRoot(root);
      setRoot(saved.root);
      flash('Default folder saved');
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }
  return <section className="card stack" style={{ padding: 16, gap: 14 }} aria-label="Projects">
    <h2 style={{ fontSize: 15, margin: 0 }}>Projects</h2>
    <FolderPicker label="Default folder for future projects" value={root} onChange={setRoot} disabled={saving || !root} />
    <div><button className="btn btn-ghost" disabled={saving || !root} onClick={save}>Save folder</button></div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function SettingsView() {
  return <div className="page" style={{ maxWidth: 1040, gap: 20 }}>
    <WorkspaceHead title="Settings" />
    <OrganizationSettings />
    <ProjectSettings />
    {window.location.protocol === 'waypoint:' && <DesktopSettings />}
  </div>;
}
