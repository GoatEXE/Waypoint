import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell, utilityProcess, type UtilityProcess } from 'electron';
import { lifecycleLog } from './lifecycle';
import { findHermes, readRuntime } from './hermesSetup';
import { changeRuntime } from './changeRuntime';
import { initialChannel } from './background';
import { icon, installDesktop } from './tray';
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { workspacePaths } from './workspace';
import { detectProviders } from './providers';
import { home, externalLink, serve, control } from './protocol';

const smoke = process.env.WAYPOINT_SMOKE_DIR;
app.setName('Waypoint');
if (process.platform === 'win32') app.setAppUserModelId('com.waypoint.desktop');
if (smoke) app.setPath('userData', smoke);
const data = app.getPath('userData');
const record = lifecycleLog(data);
const workspace = workspacePaths(data);
if (workspace.imported) {
  const sessionDir = path.join(data, 'imported', 'session');
  mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
  app.setPath('sessionData', sessionDir);
}
let changingWorkspace = false;
let restart = false;
let installUpdate: (() => void) | undefined;
const bridgePort = process.env.PORT || '3080';
const portalPort = process.env.HERMES_PORTAL_PORT || '3081';
let window: BrowserWindow | undefined;
let desktop: ReturnType<typeof installDesktop> | undefined;
let service: UtilityProcess | undefined;
let quitting = false;
let exitCode = 0;

protocol.registerSchemesAsPrivileged([{ scheme: 'waypoint', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true
} }]);

function fail(error: unknown) {
  if (quitting) return;
  record('failure');
  exitCode = 1;
  const message = error instanceof Error ? error.message : String(error);
  if (smoke) console.error(message);
  else dialog.showErrorBox('Waypoint could not run', message);
  app.quit();
}

function startService(bin: string | undefined, live: boolean) {
  const root = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const env: NodeJS.ProcessEnv = { ...process.env, DATA_DIR: workspace.data, HOST: '127.0.0.1',
    HERMES_BIN: bin || 'hermes', DRY_RUN: process.env.DRY_RUN || String(!live),
    WAYPOINT_CONTROL_DIR: path.join(data, 'control'), WAYPOINT_CONTROL_SOCKET: '',
    WAYPOINT_HERMES_HOME: workspace.home, WAYPOINT_BRIDGE_TOKEN: '',
    WAYPOINT_BRIDGE_BASE_URL: '', PORT: bridgePort };
  if (smoke) {
    env.HERMES_BIN = path.join(smoke, 'missing-hermes');
    env.HERMES_PYTHON = path.join(smoke, 'missing-python');
  }
  const key = Object.keys(env).find(name => name.toUpperCase() === 'PATH') || 'PATH';
  const locations = process.platform === 'win32'
    ? [path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'hermes', 'bin')]
    : [path.join(os.homedir(), '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin'];
  env[key] = [env[key], ...locations].filter(Boolean).join(path.delimiter);
  const child = utilityProcess.fork(path.join(root, 'service/src/desktop.mjs'), [], {
    env, cwd: data, serviceName: 'Waypoint Service'
  });
  service = child;
  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Waypoint service startup timed out.')), 30000);
    child.on('message', message => {
      if (message.type === 'ready') {
        clearTimeout(timeout);
        resolve(message.socketPath);
      }
      if (message.type === 'github' && !quitting && window && !window.isDestroyed()) {
        desktop?.show();
        void window.loadURL(home + 'connectors?connector=github');
      }
    });
    child.once('exit', code => {
      clearTimeout(timeout);
      record('service-exit', { code, quitting });
      service = undefined;
      if (quitting) {
        if (installUpdate && !code && !exitCode) {
          const recover = () => {
            dialog.showErrorBox('Update did not start', 'Waypoint will reopen. Retry the update from Desktop settings.');
            app.relaunch();
            app.exit(1);
          };
          const install = installUpdate;
          installUpdate = undefined;
          setTimeout(recover, 60000).unref();
          try { install(); } catch { recover(); }
          return;
        }
        if (restart && !code && !exitCode) app.relaunch();
        app.exit(code || exitCode);
      }
      else fail(new Error('Waypoint service exited (' + code + '). Check that port ' + bridgePort + ' is free and the data folder is writable.'));
    });
  });
}

function openExternal(raw: string) {
  const url = URL.parse(raw);
  const setup = url?.origin === 'http://127.0.0.1:' + bridgePort && /^\/connectors\/github\/start\/[a-f0-9]{32}$/.test(url.pathname);
  if (!smoke && (setup || externalLink(raw, portalPort))) void shell.openExternal(raw).catch(console.error);
}

async function run() {
  const file = path.join(path.dirname(workspace.data), 'runtime-settings.json');
  const runtime = await readRuntime(file);
  const bin = process.env.HERMES_BIN || runtime.bin || (smoke ? undefined : await findHermes());
  const socket = await startService(bin, runtime.live === true);
  const root = path.join(app.getAppPath(), 'app/dist');
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  protocol.handle('waypoint', request => {
    if (request.url === home + 'api/desktop/providers' && request.method === 'GET') {
      return detectProviders().then(found => Response.json(found, { headers: { 'cache-control': 'no-store' } }));
    }
    return serve(request, root, socket).catch(error => {
      if (!quitting) console.error(error);
      return new Response(null, { status: 502 });
    });
  });
  const win = new BrowserWindow({
    width: 1440, height: 950, minWidth: 960, minHeight: 640, show: false, icon,
    ...(smoke ? { skipTaskbar: true, opacity: 0, focusable: false } : {}),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, '../src/preload.cjs') }
  });
  window = win;
  win.on('session-end', () => record('session-end'));
  win.on('close', event => {
    if (changingWorkspace) return event.preventDefault();
    if (!quitting && desktop?.hideOnClose()) {
      event.preventDefault();
      for (const child of win.getChildWindows()) child.close();
      record('window-hidden');
      win.hide();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^waypoint:\/\/app\/api\/hermes\/ceo\/attachments\/[a-f0-9-]{36}$/.test(url)) {
      const viewer = new BrowserWindow({ parent: win, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      viewer.webContents.on('will-navigate', event => event.preventDefault());
      void viewer.loadURL(url).catch(() => viewer.close());
      return { action: 'deny' };
    }
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(home)) return;
    event.preventDefault();
    openExternal(url);
  });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.webContents.on('render-process-gone', (_event, details) => {
    record('renderer-gone', { reason: details.reason, code: details.exitCode, quitting });
    fail('Renderer exited: ' + details.reason);
  });
  desktop = installDesktop(win, socket, workspace.data, !!smoke, () => {
    record('quit-menu');
    app.quit();
  }, install => {
    if (changingWorkspace || quitting || !service) return false;
    record('quit-update');
    installUpdate = install;
    app.quit();
    return true;
  });
  function trusted(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
    return !quitting && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.startsWith(home);
  }
  ipcMain.on('waypoint:flush-drafts', event => {
    if (trusted(event)) session.defaultSession.flushStorageData();
  });
  ipcMain.handle('waypoint:choose-folder', async (event, defaultPath) => {
    if (!trusted(event) || typeof defaultPath !== 'string') throw new Error('Folder picker unavailable.');
    const result = await dialog.showOpenDialog(win, { defaultPath, properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle('waypoint:settings', event => {
    if (!trusted(event) || !desktop) throw new Error('Settings unavailable.');
    return { ...desktop.settings(), version: app.getVersion(), bin: bin && existsSync(bin) ? bin : undefined,
      liveLocked: !!process.env.DRY_RUN, hermesLocked: !!(process.env.HERMES_BIN || process.env.HERMES_PYTHON) };
  });
  ipcMain.handle('waypoint:apply', async (event, id) => {
    if (!trusted(event) || !desktop || typeof id !== 'string' || changingWorkspace || restart) return { error: 'Settings unavailable.' };
    try {
      if (!['live', 'locate', 'install'].includes(id)) {
        desktop.apply(id);
        return {};
      }
      if (smoke) return { error: 'Runtime changes disabled during testing.' };
      changingWorkspace = true;
      if (await changeRuntime(win, id, file, runtime, bin)) {
        record('quit-runtime');
        restart = true;
        setImmediate(() => app.quit());
        return { restarting: true };
      }
      return {};
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Could not apply settings.' };
    } finally {
      changingWorkspace = false;
    }
  });
  if (smoke && workspace.imported && process.platform === 'win32' && !process.env.WAYPOINT_SMOKE_RESTORE) {
    for (const name of ['Alpha', 'Beta']) {
      const directory = path.join(smoke, name);
      mkdirSync(directory);
      const result = await control(socket, '/projects', 'POST', Buffer.from(JSON.stringify({ name, directory })));
      if (!result.ok) throw new Error('Could not create smoke project');
    }
  }
  await win.loadURL(home);
  if (!smoke) return win.show();
  if (process.env.WAYPOINT_SMOKE_RESTORE === '1') {
    await (await import('./shortcutSmoke.js')).verifyRestoredDraft(win);
    desktop.menu.getMenuItemById('quit')!.click();
    return;
  }
  if (!workspace.imported) await (await import('./updateSmoke.js')).testUpdateFeed(data);
  const manifest = await control(socket, '/github/manifest', 'POST', Buffer.from('{}'));
  const setup = await manifest.json() as { url: string };
  const form = await fetch(setup.url);
  if (!(await form.text()).includes('https://github.com/settings/apps/new') || (await fetch(setup.url)).status !== 404) {
    throw new Error('GitHub browser handoff failed');
  }
  const result = await win.webContents.executeJavaScript(`(async () => {
    const config = await (await fetch('/api/config')).json();
    const org = await (await fetch('/api/organization')).json();
    const dev = await fetch('/api/dev');
    const fonts = await document.fonts.load('400 14px "Geist Variable"', 'Waypoint');
    if (!fonts.length) throw new Error('Bundled fonts did not load');
    for (let i=0;i<100 && !document.querySelector('#root input');i++) await new Promise(resolve => setTimeout(resolve,50));
    const canImport = document.body.innerText.includes('Import existing workspace');
    const write = await fetch('/api/user', { method:'PUT', headers:{'content-type':'application/json'}, body:JSON.stringify({name:'Smoke Test', about:''}) });
    return { dir:config.dataDir, org:org.organization?.key, canImport, dry:config.dryRun, write:write.status, dev:dev.status, rendered:!!document.querySelector('#root input'), isolated:typeof require === 'undefined' && typeof process === 'undefined' };
  })()`);
  console.log('Desktop smoke', JSON.stringify(result));
  if (result.dir !== workspace.data || result.org !== (workspace.imported ? 'IMP' : undefined) || result.canImport || !result.dry || result.write !== 200 || result.dev !== 403 || !result.rendered || !result.isolated) throw new Error('Desktop smoke test failed');
  if (!workspace.imported) await (await import('./providerSmoke.js')).testProviderSetup(win);
  if (process.platform === 'win32' && (Menu.getApplicationMenu() || win.isMenuBarVisible())) throw new Error('Unexpected Windows menu bar');
  const menu = desktop.menu;
  const background = menu.getMenuItemById('background')!;
  if (workspace.imported && !background.checked) throw new Error('Background preference did not persist');
  const initial = initialChannel(app.getVersion());
  const other = initial === 'beta' ? 'stable' : 'beta';
  if (desktop.settings().channel !== (workspace.imported ? other : initial)) throw new Error('Unexpected update channel');
  if (!workspace.imported) {
    await win.webContents.executeJavaScript(`(async () => {
      const bridge = window.waypointDesktop;
      if (!(await bridge.apply('unknown')).error) throw new Error('Unexpected desktop option accepted');
      await bridge.apply('background');
      await bridge.apply('${other}');
    })()`);
  } else {
    await win.loadURL(home + 'settings');
    await win.webContents.executeJavaScript(`(async () => {
      const get = label => document.querySelector('section[aria-label="Desktop"] button[aria-label="' + label + '"]');
      const wait = async check => {
        for (let i = 0; i < 100; i++) {
          if (check()) return;
          await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw new Error('Desktop settings failed to synchronize');
      };
      const toggle = () => get('Keep running when window closes');
      await wait(() => get('Live mode')?.disabled && toggle()?.getAttribute('aria-checked') === 'true');
      const channel = document.querySelector('select[aria-label="Update channel"]');
      if (channel?.value !== '${other}') throw new Error('Saved channel was not restored');
      channel.value = '${initial}';
      channel.dispatchEvent(new Event('change', { bubbles: true }));
      await wait(() => !channel.disabled && channel.value === '${initial}');
      toggle().click();
      await wait(() => !toggle().disabled && toggle().getAttribute('aria-checked') === 'false');
    })()`);
    if (desktop.settings().channel !== initial) throw new Error('Channel change did not reach updater');
    if (desktop.hideOnClose()) throw new Error('Desktop settings failed to disable background mode');
    desktop.menu.getMenuItemById('background')!.click();
    console.log('Desktop settings and native preferences passed');
  }
  if (!desktop.hideOnClose()) throw new Error('Background mode did not turn on');
  const pid = service?.pid;
  win.showInactive();
  win.close();
  if (win.isDestroyed() || win.isVisible() || !pid || service?.pid !== pid || !(await control(socket, '/healthz', 'GET')).ok) throw new Error('Closing interrupted background service');
  desktop.menu.getMenuItemById('open')!.click();
  if (!win.isVisible()) throw new Error('Failed to restore window');
  if (process.platform === 'win32') {
    if (desktop.menu.getMenuItemById('quit')?.accelerator) throw new Error('Windows quit accelerator registered');
    if (workspace.imported) await (await import('./shortcutSmoke.js')).testWindowsQuit(win);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '2', modifiers: ['control'] });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '2', modifiers: ['control'] });
  } else desktop.menu.getMenuItemById('inbox')!.click();
  const routed = await win.webContents.executeJavaScript(`(async () => {
    for (let i=0;i<50 && location.pathname !== '/inbox';i++) await new Promise(resolve => setTimeout(resolve, 20));
    return location.pathname === '/inbox';
  })()`);
  if (!routed) throw new Error('Native inbox navigation failed');
  console.log('Desktop background service, restore and navigation passed');
  if (workspace.imported) {
    desktop.menu.getMenuItemById('background')!.click();
    if (desktop.hideOnClose()) throw new Error('Background mode did not turn off');
    if (process.platform === 'win32') await (await import('./shortcutSmoke.js')).typeDraft(win);
    win.close();
  } else desktop.menu.getMenuItemById('quit')!.click();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  record('started');
  process.on('uncaughtExceptionMonitor', () => record('main-exception'));
  app.on('child-process-gone', (_, details) => record('child-gone', {
    type: details.type, reason: details.reason, code: details.exitCode, quitting
  }));
  app.on('second-instance', () => desktop?.show());
  app.on('activate', () => desktop?.show());
  app.on('window-all-closed', () => {
    if (quitting) return;
    record('quit-last-window');
    app.quit();
  });
  app.on('before-quit', event => {
    if (changingWorkspace) { record('quit-blocked'); event.preventDefault(); return; }
    if (!quitting) record('before-quit');
    if (!service) {
      quitting = true;
      desktop?.dispose();
      return;
    }
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    desktop?.dispose();
    const shutdown = () => {
      session.defaultSession.flushStorageData();
      service?.postMessage('shutdown');
    };
    if (window && !window.isDestroyed()) {
      const win = window;
      const timeout = setTimeout(() => win.destroy(), 1500);
      win.once('closed', () => { clearTimeout(timeout); shutdown(); });
      win.close();
    } else shutdown();
    setTimeout(() => { record('service-timeout'); exitCode = 1; service?.kill(); }, 75000).unref();
  });
  app.whenReady().then(run).catch(fail);
}
