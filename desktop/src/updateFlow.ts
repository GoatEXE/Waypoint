export interface UpdateSource {
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string } } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
}

type Phase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing';
export type Prompt = 'current' | 'failed' | 'download' | 'install' | 'unpublished';

export class UpdateFlow {
  phase: Phase = 'idle';
  version = '';
  private stopped = false;
  private busy = false;

  constructor(
    private source: UpdateSource,
    private ask: (prompt: Prompt, version: string) => Promise<boolean>,
    private changed: () => void,
    private restart: (install: () => void) => boolean
  ) {}

  get label() {
    switch (this.phase) {
      case 'checking': return 'Checking for updates…';
      case 'available': return 'Download Waypoint ' + this.version + '…';
      case 'downloading': return 'Downloading Waypoint ' + this.version + '…';
      case 'ready': return 'Restart to install ' + this.version + '…';
      case 'installing': return 'Installing update…';
      default: return 'Check for Updates…';
    }
  }

  private set(phase: Phase) {
    this.phase = phase;
    if (!this.stopped) this.changed();
  }

  stop() { this.stopped = true; }

  get canReset() { return !this.busy && !this.stopped && this.phase !== 'installing'; }

  reset() {
    if (!this.canReset) throw new Error('Finish the current update operation first.');
    this.version = '';
    this.set('idle');
  }

  async run(manual: boolean) {
    if (this.stopped || this.busy || this.phase === 'installing' || (!manual && this.phase !== 'idle')) return;
    this.busy = true;
    try {
      if (this.phase === 'idle') {
        this.set('checking');
        const result = await this.source.checkForUpdates();
        if (this.stopped) return;
        if (!result) throw new Error('No update source');
        if (!result.isUpdateAvailable) {
          this.set('idle');
          if (manual) await this.ask('current', '');
          return;
        }
        this.version = result.updateInfo.version;
        this.set('available');
      }
      if (this.phase === 'available') {
        if (!await this.ask('download', this.version) || this.stopped) return;
        this.set('downloading');
        await this.source.downloadUpdate();
        if (this.stopped) return;
        this.set('ready');
      }
      if (await this.ask('install', this.version) && !this.stopped) {
        this.set('installing');
        if (!this.restart(() => this.source.quitAndInstall())) this.set('ready');
      }
    } catch (error) {
      if (this.stopped) return;
      const unpublished = /No published versions on GitHub|ensure a production release exists.*404/is.test(String(error));
      const checking = this.phase === 'checking';
      this.set('idle');
      if (manual || !checking) await this.ask(unpublished ? 'unpublished' : 'failed', '');
    } finally {
      this.busy = false;
      if (!this.stopped) this.changed();
    }
  }
}
