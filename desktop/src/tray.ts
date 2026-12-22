import { app, BrowserWindow, dialog, Menu, nativeImage, Notification, Tray, type MenuItemConstructorOptions as Item } from 'electron';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { activity, initialChannel, newAttention, readPreferences, savePreferences, type Activity, type Pod, type Preferences, type Task } from './background';
import { control } from './protocol';
import { installUpdates } from './updates';

const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';
const icons = path.join(__dirname, 'icons');
export const icon = path.join(icons, 'icon.png');

export function installDesktop(win: BrowserWindow, socket: string, data: string, smoke: boolean, quitApp: () => void, restart: (install: () => void) => boolean) {
  const file = path.join(app.getPath('userData'), 'desktop.json');
  let prefs = readPreferences(file);
  let menu: Menu;
  let tray: Tray | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let notice: Notification | undefined;
  let last: Activity | undefined;
  let state = 'Waypoint is starting';
  let counts = '';
  const channel = initialChannel(app.getVersion(), prefs.channel);
  if (!prefs.channel) {
    prefs.channel = channel;
    try { savePreferences(file, prefs); }
    catch { console.warn('Could not save the default update channel.'); }
  }
  const updates = installUpdates(win, smoke, updateMenus, restart, channel);

  function show() {
    if (stopped || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function go(route: string) {
    show();
    if (!stopped && !win.isDestroyed()) win.webContents.send('waypoint:navigate', route);
  }

  function toggle(key: Exclude<keyof Preferences, 'channel'>, label: string, enabled = true): Item {
    return {
      id: key, label, type: 'checkbox', checked: enabled && prefs[key], enabled,
      click: item => {
        const next = { ...prefs, [key]: item.checked };
        try {
          savePreferences(file, next);
          prefs = next;
          if (!prefs.notifications) notice?.close();
        } catch {
          dialog.showErrorBox('Could not save settings', 'Check that the Waypoint data folder is writable.');
        }
        updateMenus();
      }
    };
  }

  function settings(): Item[] {
    const items = [
      toggle('background', 'Keep running when window closes', !!tray),
      toggle('minimize', 'Hide to tray when minimized', !!tray),
      toggle('notifications', 'Notify me about new inbox items', Notification.isSupported())
    ];
    if (app.isPackaged && !smoke && (mac || process.platform === 'win32')) {
      items.push({
        id: 'login', type: 'checkbox', label: 'Open at login', checked: app.getLoginItemSettings().openAtLogin,
        click: item => {
          app.setLoginItemSettings({ openAtLogin: item.checked });
          updateMenus();
        }
      });
    }
    return items;
  }

  const open: Item = { id: 'open', label: 'Open Waypoint', click: show };
  const quit: Item = { id: 'quit', label: 'Quit Waypoint', accelerator: windows ? undefined : 'CmdOrCtrl+Q', click: quitApp };
  const nav: Item[] = [
    { id: 'tasks', label: 'Tasks', accelerator: 'CmdOrCtrl+1', click: () => go('/tasks') },
    { id: 'inbox', label: 'Inbox', accelerator: 'CmdOrCtrl+2', click: () => go('/inbox') },
    { id: 'settings', label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => go('/settings') }
  ];

  if (windows) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.control || input.shift || input.alt || input.meta) return;
      const item = nav.find(item => item.accelerator?.toLowerCase() === 'cmdorctrl+' + input.key.toLowerCase());
      if (!item?.id) return;
      event.preventDefault();
      if (!input.isAutoRepeat) menu.getMenuItemById(item.id)?.click();
    });
  }

  function updateTray() {
    if (!tray || stopped) return;
    tray.setToolTip(['Waypoint', state, counts].filter(Boolean).join(' · '));
    const contextMenu = Menu.buildFromTemplate([
      { label: state, enabled: false },
      ...(counts ? [{ label: counts, enabled: false }] : []),
      { type: 'separator' }, open,
      { type: 'separator' }, updates.menu(show), { label: 'Desktop options', submenu: settings() }, { ...quit, accelerator: undefined }
    ]);
    if (smoke && nav.some(item => item.id && contextMenu.getMenuItemById(item.id))) throw new Error('Unexpected tray navigation');
    tray.setContextMenu(contextMenu);
  }

  function updateMenus() {
    if (stopped) return;
    const desktop: Item[] = [open, ...nav, { type: 'separator' }, updates.menu(show), ...settings(), { type: 'separator' }, quit];
    menu = Menu.buildFromTemplate([
      { label: 'Waypoint', submenu: mac ? [{ role: 'about' }, { type: 'separator' }, ...desktop] : desktop },
      { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
      { role: 'help', submenu: [{ label: 'Waypoint Help', click: () => go('/help') }] }
    ]);
    Menu.setApplicationMenu(windows ? null : menu);
    updateTray();
    if (!win.isDestroyed()) win.webContents.send('waypoint:settings-changed');
  }

  function publish(text: string, summary = '') {
    if (state === text && counts === summary) return;
    state = text;
    counts = summary;
    updateTray();
  }

  async function read<T>(route: string): Promise<T> {
    const response = await control(socket, route, 'GET');
    if (!response.ok) throw new Error('Status unavailable');
    return await response.json() as T;
  }

  async function refresh() {
    try {
      if (!existsSync(path.join(data, 'organization.json'))) return publish('Setup in progress');
      const { runtime } = await read<{ runtime: { running: boolean; state: string } }>('/hermes/status');
      if (!runtime.running) return publish(runtime.state === 'hermes_unavailable' ? 'Hermes unavailable' : 'CEO stopped');
      const [{ tasks }, { pods }] = await Promise.all([read<{ tasks: Task[] }>('/tasks'), read<{ pods: Pod[] }>('/pods')]);
      if (stopped) return;
      const next = activity(tasks, pods);
      const added = newAttention(last, next);
      last = next;
      publish('CEO running', next.running + ' running · ' + next.inbox.size + ' in inbox');
      if (added && prefs.notifications && !win.isFocused() && Notification.isSupported() && !smoke) {
        notice?.close();
        notice = new Notification({ title: 'Waypoint', body: added === 1 ? 'One new item needs your attention.' : added + ' new items need your attention.', icon });
        notice.on('click', () => go('/inbox'));
        notice.show();
      }
    } catch {
      publish('Status unavailable');
    } finally {
      if (!stopped) timer = setTimeout(refresh, 30000);
    }
  }

  try {
    const image = nativeImage.createFromPath(path.join(icons, mac ? 'trayTemplate.png' : 'tray.png'));
    if (image.isEmpty()) throw new Error('Tray image is empty');
    if (mac) image.setTemplateImage(true);
    tray = new Tray(image);
    if (!mac) tray.on('click', show);
  } catch (error) {
    if (smoke) throw error;
    console.warn('Tray unavailable. Closing the window will quit Waypoint.', error);
  }
  updateMenus();
  void refresh();
  win.on('minimize', () => { if (tray && prefs.minimize && !stopped) win.hide(); });

  return {
    show,
    get menu() { return menu; },
    settings() {
      const options = ['background', 'minimize', 'notifications', 'login'].map(id => menu?.getMenuItemById(id))
        .flatMap(item => item ? [{ id: item.id, label: item.label, enabled: item.enabled, checked: item.checked }] : []);
      const update = menu?.getMenuItemById('updates');
      return { options, channel: updates.channel, canChange: updates.canChange, update: update && { enabled: update.enabled, label: update.label } };
    },
    apply(id: string) {
      if (id === 'stable' || id === 'beta') {
        if (!updates.canChange) throw new Error('Finish the current update operation first.');
        const next = { ...prefs, channel: id } as Preferences;
        savePreferences(file, next);
        prefs = next;
        updates.setChannel(id);
        return;
      }
      if (!['background', 'minimize', 'notifications', 'login', 'updates'].includes(id)) throw new Error('Unknown desktop option.');
      const item = menu.getMenuItemById(id);
      if (!item?.enabled || (smoke && id === 'updates')) throw new Error('Option unavailable.');
      item.click();
    },
    hideOnClose: () => !!tray && prefs.background && !stopped,
    dispose() {
      stopped = true;
      updates.dispose();
      clearTimeout(timer);
      notice?.close();
      tray?.destroy();
      tray = undefined;
    }
  };
}
