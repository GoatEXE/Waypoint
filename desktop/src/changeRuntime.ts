import { dialog, type BrowserWindow } from 'electron';
import path from 'node:path';
import { executable } from './providers';
import { findHermes, hermesVersion, installHermes, writeRuntime, type RuntimeOptions } from './hermesSetup';

export async function changeRuntime(win: BrowserWindow, id: string, file: string, options: RuntimeOptions, currentBin: string | undefined) {
  const confirm = async (message: string, detail: string, action: string) => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', message, detail, buttons: ['Cancel', action], defaultId: 0, cancelId: 0
    });
    return response === 1;
  };
  if (id === 'live') {
    if (process.env.DRY_RUN) throw new Error('DRY_RUN controls this setting.');
    const live = !options.live;
    const detail = live
      ? 'Live mode permits hiring agents, creating pods and opening dashboards. Agents run as your user and may change files or use paid services. Restarting stops the managed gateway.'
      : 'Dry run disables hiring agents, creating pods and opening dashboards. Existing agents can still run. Restarting stops the managed gateway.';
    if (!await confirm(live ? 'Enable live mode?' : 'Return to dry run?', detail, 'Apply and restart')) return false;
    await writeRuntime(file, { ...options, live });
    return true;
  }
  if (process.env.HERMES_BIN || process.env.HERMES_PYTHON) throw new Error('Hermes is configured by the launch environment.');
  let bin: string | undefined;
  if (id === 'locate') {
    const selected = await dialog.showOpenDialog(win, {
      title: 'Select the trusted Hermes executable', properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Hermes', extensions: ['exe'] }] : undefined
    });
    if (selected.canceled) return false;
    bin = selected.filePaths[0];
    const expected = process.platform === 'win32' ? 'hermes.exe' : 'hermes';
    if (path.basename(bin).toLowerCase() !== expected || !await executable(bin).catch(() => false)) {
      throw new Error('Choose the executable named ' + expected + '.');
    }
    if (!await confirm('Use this Hermes installation?', bin + '\n\nWaypoint will run this program as your user. Only select a trusted installation.', 'Use and restart')) return false;
  } else if (id === 'install') {
    bin = await findHermes();
    if (bin) {
      if (!await confirm('Use the existing Hermes installation?', bin + '\n\nWaypoint will restart with this executable.', 'Use and restart')) return false;
    } else {
      if (currentBin && await executable(currentBin).catch(() => false)) throw new Error('An existing installation is already selected.');
      if (!await confirm('Install Hermes ' + hermesVersion + '?', 'Waypoint will download and verify the official installer from NousResearch on GitHub. It installs Hermes and its dependencies under your account and may update your PATH. Optional browser and computer-use tools are skipped. Waypoint will restart when installation finishes.', 'Install and restart')) return false;
      await installHermes();
      bin = await findHermes();
      if (!bin) throw new Error('The installer finished, but Hermes was not found. Choose its executable to continue.');
    }
  } else throw new Error('Unknown runtime option.');
  await writeRuntime(file, { ...options, bin });
  return true;
}
