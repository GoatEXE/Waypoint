import { useEffect, useState } from 'react';
import { useStore } from '../store';

type Option = { id: string; label: string; enabled: boolean; checked: boolean };
type Snapshot = {
  channel: 'stable' | 'beta'; canChange: boolean;
  version: string; bin?: string; liveLocked: boolean; hermesLocked: boolean;
  options: Option[]; update?: Pick<Option, 'label' | 'enabled'>;
};

declare global {
  interface Window {
    waypointDesktop?: {
      flushDrafts?(): void;
      chooseFolder(path: string): Promise<string | null>;
      settings(): Promise<Snapshot>;
      apply(id: string): Promise<{ error?: string; restarting?: boolean }>;
    };
  }
}

const row = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } as const;

export function DesktopSettings({ setup = false }: { setup?: boolean }) {
  const { state } = useStore();
  const [info, setInfo] = useState<Snapshot>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const bridge = window.waypointDesktop;
  useEffect(() => {
    if (!bridge) return;
    const refresh = () => void bridge.settings().then(setInfo).catch(() => setError('Could not read desktop settings.'));
    refresh();
    window.addEventListener('waypoint:settings-changed', refresh);
    return () => window.removeEventListener('waypoint:settings-changed', refresh);
  }, [bridge]);

  async function apply(id: string) {
    if (!bridge || busy) return;
    setError('');
    setBusy(id);
    try {
      const result = await bridge.apply(id);
      if (result.restarting) return setBusy('restart');
      if (result.error) setError(result.error);
      setInfo(await bridge.settings());
    } catch { setError('Could not apply desktop settings.'); }
    setBusy('');
  }

  if (!info) return <span role="status">{error || (bridge ? 'Loading desktop settings…' : 'Desktop settings unavailable.')}</span>;
  const options = [...info.options, { id: 'live', label: 'Live mode', enabled: !!state.config && !info.liveLocked, checked: state.config?.dryRun === false }];
  const hermes = <div className="stack" style={{ gap: 8 }}>
    <div style={{ overflowWrap: 'anywhere' }}>
      {setup ? 'Waypoint needs Hermes to run your agents.' : <><strong>Hermes</strong> {info.bin || (info.hermesLocked ? '' : 'No executable found')}</>}
      {info.hermesLocked && ' The launch environment controls Hermes.'}
    </div>
    <div style={row}>
      {!info.hermesLocked && <>
        {!info.bin && <button type="button" className="btn btn-primary sm" disabled={!!busy} onClick={() => void apply('install')}>Install Hermes</button>}
        <button type="button" className="btn btn-ghost sm" disabled={!!busy} onClick={() => void apply('locate')}>Choose existing installation</button>
      </>}
      <a className="text-link" href="https://hermesagent.com/docs/getting-started/installation" target="_blank" rel="noreferrer">Installation guide</a>
    </div>
    {busy === 'install' && <span role="status">Setting up Hermes. This may take several minutes.</span>}
    {busy === 'restart' && <span role="status">Restarting Waypoint…</span>}
    {error && <span role="alert" className="form-error">{error}</span>}
  </div>;
  if (setup) return hermes;
  return <section className="card stack" style={{ padding: 16, gap: 14, fontSize: 13 }} aria-label="Desktop">
    <div style={row}>
      <h2 style={{ margin: 0, fontSize: 14 }}>Desktop</h2>
      <span style={{ color: 'var(--muted)', flex: 1 }}>v{info.version}</span>
      {info.update && <button type="button" className="btn btn-ghost sm" disabled={!!busy || !info.update.enabled} onClick={() => void apply('updates')}>{info.update.label}</button>}
    </div>
    <label style={{ ...row, justifyContent: 'space-between' }}>
      Update channel
      <select className="input" style={{ width: 'auto' }} aria-label="Update channel" value={info.channel} disabled={!!busy || !info.canChange} onChange={event => void apply(event.target.value)}>
        <option value="stable">Stable</option>
        <option value="beta">Beta</option>
      </select>
    </label>
    <div style={{ color: 'var(--muted)' }}>{info.channel === 'beta' ? 'Receive beta and stable releases. Beta versions may have bugs.' : 'Receive stable releases only. Switching channels keeps your current version installed.'}</div>
    {options.map(option => <div key={option.id} style={{ ...row, justifyContent: 'space-between' }}>
      <span>{option.label}</span>
      <button type="button" className={'switch' + (option.checked ? '' : ' off')} role="switch" aria-label={option.label} aria-checked={option.checked} disabled={!!busy || !option.enabled} onClick={() => void apply(option.id)}><div /></button>
    </div>)}
    <div style={{ color: 'var(--muted)' }}>{info.liveLocked ? 'The DRY_RUN environment variable controls live mode.' : 'Live mode allows hiring agents, creating pods and opening dashboards. Changing modes restarts Waypoint.'}</div>
    {hermes}
  </section>;
}
