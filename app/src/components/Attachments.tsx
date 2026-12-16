import { useCallback, useState, useSyncExternalStore } from 'react';
import { api, attachmentUrl, type CeoAttachment } from '../api';
import { acceptFiles, formatSize, isImageType, pastedName } from '../attachmentsModel';
import { errorText } from '../runtimeHealth';

interface DraftItem { key: number; name: string; size: number; preview: string | null; status: 'uploading' | 'ready' | 'error'; attachment?: CeoAttachment; error?: string }

function readBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

function makeDraft() {
  let items: DraftItem[] = [];
  const listeners = new Set<() => void>();
  return {
    nextKey: 0,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    snapshot: () => items,
    update: (change: (current: DraftItem[]) => DraftItem[]) => {
      items = change(items);
      listeners.forEach(fn => fn());
    },
  };
}

const drafts = new Map<string, ReturnType<typeof makeDraft>>();

export function discardFiles(id: string) {
  const draft = drafts.get(id);
  for (const item of draft?.snapshot() ?? []) if (item.preview) URL.revokeObjectURL(item.preview);
  drafts.delete(id);
}

export function useAttachmentDraft(id: string) {
  const [draft] = useState(() => {
    const value = drafts.get(id) ?? makeDraft();
    drafts.set(id, value);
    return value;
  });
  const items = useSyncExternalStore(draft.subscribe, draft.snapshot);
  const [notice, setNotice] = useState('');

  const add = useCallback((list: FileList | File[] | null, pasted = false) => {
    const files = Array.from(list || []);
    if (!files.length) return;
    const { accepted, error } = acceptFiles(draft.snapshot().length, files);
    setNotice(error);
    const added = accepted.map((file, i): [DraftItem, File] => {
      draft.nextKey += 1;
      const name = pasted ? pastedName(file, draft.snapshot().length + i) : file.name || 'file';
      return [{ key: draft.nextKey, name, size: file.size, preview: isImageType(file.type) ? URL.createObjectURL(file) : null, status: 'uploading' }, file];
    });
    if (!added.length) return;
    draft.update(current => [...current, ...added.map(([item]) => item)]);
    for (const [item, file] of added) {
      const update = (patch: Partial<DraftItem>) => draft.update(current => current.map(x => x.key === item.key ? { ...x, ...patch } : x));
      readBase64(file)
        .then(data => api.uploadCeoAttachment(item.name, data))
        .then(attachment => update({ status: 'ready', attachment }))
        .catch(err => update({ status: 'error', error: errorText(err) }));
    }
  }, [draft]);

  const remove = useCallback((key: number) => {
    draft.update(current => {
      const gone = current.find(x => x.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return current.filter(x => x.key !== key);
    });
    setNotice('');
  }, [draft]);

  const clear = useCallback(() => {
    for (const item of draft.snapshot()) if (item.preview) URL.revokeObjectURL(item.preview);
    draft.update(() => []);
    setNotice('');
  }, [draft]);

  const ready = items.filter(x => x.status === 'ready' && x.attachment).map(x => x.attachment!);
  const uploading = items.some(x => x.status === 'uploading');
  const failed = items.some(x => x.status === 'error');
  return { items, ready, uploading, failed, notice, add, remove, clear };
}

export type AttachmentDraft = ReturnType<typeof useAttachmentDraft>;

export function AttachmentTray({ draft }: { draft: AttachmentDraft }) {
  if (!draft.items.length && !draft.notice) return null;
  return (
    <div className="att-tray">
      {draft.items.map(item => (
        <div key={item.key} className={'att-chip' + (item.status === 'error' ? ' error' : '')} title={item.error || `${item.name} · ${formatSize(item.size)}`}>
          {item.preview ? <img className="att-chip-thumb" src={item.preview} alt="" /> : <span className="att-chip-icon" aria-hidden="true">{fileBadge(item.name)}</span>}
          <span className="att-chip-text">
            <span className="att-chip-name ellipsis">{item.name}</span>
            <span className="att-chip-meta">{item.status === 'uploading' ? 'Uploading…' : item.status === 'error' ? 'Upload failed' : formatSize(item.size)}</span>
          </span>
          <button type="button" className="att-chip-remove" aria-label={`Remove ${item.name}`} onClick={() => draft.remove(item.key)}>×</button>
        </div>
      ))}
      {draft.notice && <div className="att-notice" role="alert">{draft.notice}</div>}
    </div>
  );
}

function fileBadge(name: string) {
  const ext = name.includes('.') ? name.split('.').pop()!.slice(0, 4).toUpperCase() : '';
  return ext || 'FILE';
}

export function MessageAttachments({ attachments }: { attachments: CeoAttachment[] }) {
  if (!attachments.length) return null;
  const images = attachments.filter(a => isImageType(a.type));
  const files = attachments.filter(a => !isImageType(a.type));
  return (
    <div className="att-list">
      {images.length > 0 && (
        <div className={'att-images' + (images.length === 1 ? ' one' : '')}>
          {images.map(a => (
            <a key={a.id} className="att-image" href={attachmentUrl(a.id)} target="_blank" rel="noreferrer" title={a.name}>
              <img src={attachmentUrl(a.id)} alt={a.name} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {files.map(a => (
        <a key={a.id} className="att-chip att-file" href={attachmentUrl(a.id)} download={a.name} title={`Download ${a.name}`}>
          <span className="att-chip-icon" aria-hidden="true">{fileBadge(a.name)}</span>
          <span className="att-chip-text">
            <span className="att-chip-name ellipsis">{a.name}</span>
            <span className="att-chip-meta">{formatSize(a.size)}</span>
          </span>
        </a>
      ))}
    </div>
  );
}
