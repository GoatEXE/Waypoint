type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function createDrafts(storage: () => DraftStorage, persist?: () => void) {
  let workspace = '';
  const texts = new Map<string, string>();
  const pending = new Set<string>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const key = (id: string) => 'ceo-draft:' + JSON.stringify([workspace, id]);
  const notify = () => listeners.forEach(listener => listener());

  function read(id: string) {
    if (!texts.has(id) && workspace) {
      try { texts.set(id, storage().getItem(key(id)) ?? ''); } catch {}
    }
    return texts.get(id) ?? '';
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!workspace || !pending.size) return;
    for (const id of pending) {
      const text = texts.get(id);
      try {
        if (text) storage().setItem(key(id), text);
        else storage().removeItem(key(id));
        pending.delete(id);
      } catch {}
    }
    persist?.();
  }

  function write(id: string, text: string) {
    texts.set(id, text);
    pending.add(id);
    if (!text) flush();
    else timer ??= setTimeout(flush, 500);
    notify();
  }

  return {
    read, write, flush,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setWorkspace(directory: string) {
      if (!directory || directory === workspace) return;
      if (workspace) {
        flush();
        pending.clear();
        texts.clear();
      }
      workspace = directory;
      flush();
      notify();
    },
    async send(id: string, submit: () => Promise<{ ok: boolean }>) {
      const directory = workspace;
      const text = read(id);
      flush();
      const result = await submit();
      if (result.ok && directory === workspace && text && read(id) === text) write(id, '');
    },
  };
}
