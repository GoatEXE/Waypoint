import { app, BrowserWindow, dialog, shell, type MenuItemConstructorOptions } from 'electron';
import { autoUpdater, type AppUpdater } from 'electron-updater';
import { UpdateFlow, type Prompt } from './updateFlow';

const releases = 'https://github.com/GoatEXE/Waypoint/releases';

export function configureUpdater(source: AppUpdater) {
  source.autoDownload = false;
  source.autoInstallOnAppQuit = false;
  source.allowPrerelease = false;
  source.allowDowngrade = false;
  source.disableWebInstaller = true;
  source.logger = null;
  return source;
}

export function installUpdates(win: BrowserWindow, smoke: boolean, changed: () => void, restart: (install: () => void) => boolean) {
  const supported = app.isPackaged && !smoke && (process.platform !== 'linux' || Boolean(process.env.APPIMAGE));
  const browserOnly = process.platform === 'darwin' && String(require('../../package.json').waypointSignedMac) !== 'true';
  let timer: NodeJS.Timeout | undefined;
  let pending: (() => void) | undefined;
  let flow: UpdateFlow | undefined;
  let stopped = false;

  async function prompt(kind: Prompt, version: string) {
    if (stopped || win.isDestroyed()) return false;
    const messages = {
      current: 'Waypoint ' + app.getVersion() + ' is up to date.',
      unpublished: 'No stable release has been published yet.',
      failed: 'Waypoint could not check or download the update.',
      download: 'Waypoint ' + version + ' is available.',
      install: 'Restart to install Waypoint ' + version + '?'
    };
    const action = kind === 'download' ? (browserOnly ? 'View releases' : 'Download') : 'Restart and install';
    const question = kind === 'download' || kind === 'install';
    const result = await dialog.showMessageBox(win, {
      type: kind === 'failed' ? 'warning' : 'info',
      message: messages[kind],
      detail: kind === 'install' ? 'Save your work first. Restarting stops the Waypoint service and its managed Hermes gateway.' :
        kind === 'failed' ? 'Check your connection and try again from the Waypoint menu.' :
        kind === 'download' ? 'You are running Waypoint ' + app.getVersion() + '.' : '',
      buttons: question ? ['Later', action] : ['OK'], defaultId: 0, cancelId: 0
    });
    if (result.response === 1 && !stopped) {
      if (!browserOnly) return true;
      await shell.openExternal(releases);
    }
    return false;
  }

  if (supported) {
    flow = new UpdateFlow(configureUpdater(autoUpdater), async (kind, version) => {
      if (!win.isVisible() || win.isMinimized() || !win.isFocused()) {
        if (kind === 'download' || kind === 'install') {
          pending = () => { pending = undefined; void flow?.run(true); };
        }
        return false;
      }
      return prompt(kind, version);
    }, changed, restart);
    const check = () => {
      void flow?.run(false);
      timer = setTimeout(check, 6 * 60 * 60 * 1000);
    };
    timer = setTimeout(check, 30000);
    win.on('focus', () => pending?.());
  }

  function menu(show: () => void): MenuItemConstructorOptions {
    return {
      id: 'updates', label: flow ? (browserOnly && flow.phase === 'available' ? 'View Waypoint ' + flow.version + ' release…' : flow.label) : 'View Releases…',
      enabled: !flow || ['idle', 'ready', 'available'].includes(flow.phase),
      click: () => {
        if (!flow) { void shell.openExternal(releases).catch(console.error); return; }
        pending = undefined;
        show();
        void flow.run(true);
      }
    };
  }

  return {
    menu,
    dispose() {
      stopped = true;
      clearTimeout(timer);
      pending = undefined;
      flow?.stop();
    }
  };
}
