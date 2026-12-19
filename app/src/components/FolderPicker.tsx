import { useRef, useState } from 'react';
import { api } from '../api';

type Props = {
  label: string;
  value: string;
  onChange: (path: string) => void;
  optional?: boolean;
  disabled?: boolean;
};

export function FolderPicker({ label, value, onChange, optional, disabled }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [listing, setListing] = useState<Awaited<ReturnType<typeof api.folders>>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function browse(directory?: string, fallbackHome = false) {
    setBusy(true);
    setError('');
    try {
      const next = await api.folders(directory).catch(e => {
        if (fallbackHome && directory) return api.folders();
        throw e;
      });
      setListing(next);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }

  async function choose() {
    setError('');
    if (window.waypointDesktop) {
      try {
        const selected = await window.waypointDesktop.chooseFolder(value);
        if (selected) onChange(selected);
      } catch (e) { setError(String(e)); }
      return;
    }
    setListing(undefined);
    dialog.current?.showModal();
    void browse(value || undefined, true);
  }

  return <div className="field" role="group" aria-label={label}>
    <span className="field-label">{label}</span>
    {value && <div style={{ overflowWrap: 'anywhere' }}>{value}</div>}
    <div style={{ display: 'flex', gap: 8 }}>
      <button type="button" className="btn btn-ghost" disabled={disabled || busy} onClick={choose}>{value ? 'Change folder' : 'Choose folder'}</button>
      {optional && value && <button type="button" className="btn btn-ghost" disabled={disabled} onClick={() => onChange('')}>Clear</button>}
    </div>
    {window.waypointDesktop && error && <div role="alert">{error}</div>}
    <dialog ref={dialog} className="folder-browser" aria-label="Choose folder" onKeyDown={e => e.stopPropagation()}>
      <div className="stack" style={{ gap: 12 }}>
        <strong style={{ overflowWrap: 'anywhere' }}>{listing ? listing.directory || 'Drives' : 'Choose folder'}</strong>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => browse()}>Home</button>
          {listing && listing.parent !== null && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => browse(listing.parent!)}>Up</button>}
        </div>
        <div className="folder-entries" key={listing?.directory} aria-busy={busy}>
          {busy ? 'Loading folders…' : listing?.folders.map(name => (
            <button type="button" key={name} className="dash-row" onClick={() => browse(listing.directory ? listing.directory.replace(/[\\/]$/, '') + '/' + name : name)}>
              <span className="ellipsis">{name}</span><span aria-hidden="true">›</span>
            </button>
          ))}
          {!busy && listing?.folders.length === 0 && 'No subfolders'}
        </div>
        {error && <div role="alert">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !listing?.directory} onClick={() => {
            if (listing?.directory) onChange(listing.directory);
            dialog.current?.close();
          }}>Select folder</button>
        </div>
      </div>
    </dialog>
  </div>;
}
