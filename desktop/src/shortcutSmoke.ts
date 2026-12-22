import type { BrowserWindow } from 'electron';

export async function typeDraft(win: BrowserWindow) {
  await win.webContents.executeJavaScript(`{
    const input = document.querySelector('.composer textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Unsent draft');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
}

export async function verifyRestoredDraft(win: BrowserWindow) {
  await win.webContents.executeJavaScript(`(async () => {
    for (let i = 0; i < 100; i++) {
      if (document.querySelector('.composer textarea:enabled')?.value === 'Unsent draft') return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error('Missing CEO draft after restart');
  })()`);
  console.log('CEO draft restored after desktop restart');
}

export async function testWindowsQuit(win: BrowserWindow) {
  const contents = win.webContents;
  await contents.executeJavaScript(`(async () => {
    const wait = async find => {
      for (let i = 0; i < 100; i++) {
        const element = find();
        if (element) return element;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw new Error('Could not open CEO composer');
    };
    document.querySelector('#pane-toggle[aria-expanded="false"]')?.click();
    (await wait(() => document.querySelector('.conversation-bar .btn'))).click();
    const title = await wait(() => document.querySelector('[aria-label="Conversation title"]'));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Shortcut test');
    title.dispatchEvent(new Event('input', { bubbles: true }));
    (await wait(() => title.form.querySelector('button.btn-primary:enabled'))).click();
    await wait(() => document.querySelector('.composer textarea:enabled'));
  })()`);
  for (const selector of ['.composer textarea', '#pane-toggle']) {
    await contents.executeJavaScript(`{
      const target = document.querySelector('${selector}');
      target.focus();
      if (document.activeElement !== target) throw new Error('Shortcut test focus failed');
      target.addEventListener('keydown', e => {
        if (e.ctrlKey && e.key.toLowerCase() === 'q') target.dataset.received = 'yes';
      }, { once: true });
    }`);
    for (const type of ['keyDown', 'keyUp'] as const) {
      contents.sendInputEvent({ type, keyCode: 'Q', modifiers: ['control'] });
    }
    if (!await contents.executeJavaScript(`document.activeElement.dataset.received === 'yes'`)) {
      throw new Error('Ctrl+Q did not reach ' + selector);
    }
  }
  console.log('Windows Ctrl+Q passed in CEO composer and header');
}
