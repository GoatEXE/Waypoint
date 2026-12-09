const CACHED_READS = [
  /^\/tasks$/,
  /^\/org\/seats$/,
  /^\/org\/seats\/[^/]+$/,
  /^\/hermes\/status$/,
  /^\/hermes\/skills$/,
  /^\/hermes\/ceo\/threads$/,
  /^\/user\/usage$/,
  /^\/user\/memory$/,
  /^\/pods$/,
];

export function cacheableRead(method, url) {
  if (method !== 'GET') return false;
  if (url.pathname === '/hermes/status' && url.searchParams.get('nativeAuth') === 'fresh') return false;
  return CACHED_READS.some((pattern) => pattern.test(url.pathname));
}

export class ReadCache {
  constructor({ freshMs = 2000, warmMs = 6000, activeMs = 120000, concurrency = 3, now = Date.now, logger } = {}) {
    this.freshMs = freshMs;
    this.warmMs = warmMs;
    this.activeMs = activeMs;
    this.concurrency = concurrency;
    this.now = now;
    this.logger = logger;
    this.entries = new Map();
    this.generation = 0;
    this.timer = null;
  }

  async get(key, load) {
    const entry = this.entries.get(key) || this.#create(key, load);
    entry.load = load;
    entry.usedAt = this.now();
    if (entry.hasValue) {
      if (this.now() - entry.at >= this.freshMs) void this.#refresh(entry).catch(() => undefined);
      return entry.value;
    }
    return this.#refresh(entry);
  }

  clear() {
    this.generation += 1;
    this.entries.clear();
  }

  async warm() {
    const now = this.now();
    const due = [];
    for (const [key, entry] of this.entries) {
      if (now - entry.usedAt > this.activeMs) this.entries.delete(key);
      else if (!entry.refreshing && now - entry.at >= this.freshMs) due.push(entry);
    }
    let next = 0;
    const worker = async () => {
      while (next < due.length) {
        const entry = due[next];
        next += 1;
        await this.#refresh(entry).catch(() => undefined);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, due.length) }, worker));
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.warm(); }, this.warmMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  #create(key, load) {
    const entry = { key, load, hasValue: false, value: undefined, at: 0, usedAt: 0, refreshing: null };
    this.entries.set(key, entry);
    return entry;
  }

  #refresh(entry) {
    if (entry.refreshing) return entry.refreshing;
    const generation = this.generation;
    const run = Promise.resolve().then(() => entry.load()).then((value) => {
      if (generation === this.generation && this.entries.get(entry.key) === entry) {
        entry.value = value;
        entry.hasValue = true;
        entry.at = this.now();
      }
      return value;
    }, (error) => {
      if (entry.hasValue) this.logger?.warn?.('read_refresh_failed', { key: entry.key, message: error.message });
      else if (this.entries.get(entry.key) === entry) this.entries.delete(entry.key);
      throw error;
    }).finally(() => { entry.refreshing = null; });
    entry.refreshing = run;
    return run;
  }
}
