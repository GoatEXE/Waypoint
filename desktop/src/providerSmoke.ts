import type { BrowserWindow } from 'electron';

export async function testProviderSetup(win: BrowserWindow) {
  await win.webContents.executeJavaScript(`(async () => {
    const original = window.fetch;
    const installed = await (await original('/api/desktop/providers')).json();
    if (Object.keys(installed).sort().join(',') !== 'claude,codex' || Object.values(installed).some(value => typeof value !== 'boolean')) throw new Error('Invalid provider discovery result');
    let connected = false;
    const get = selector => document.querySelector(selector);
    const wait = async (check, label) => {
      for (let i = 0; i < 80; i++) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Onboarding failed at ' + label);
    };
    const action = label => [...document.querySelectorAll('.setup-body button')].find(button => button.textContent === label);
    await wait(() => action('Install Hermes') && action('Choose existing installation'), 'missing Hermes');
    for (const label of ['Install Hermes', 'Choose existing installation']) {
      const button = action(label);
      if (button.disabled || button.type !== 'button') throw new Error('Unavailable onboarding action ' + label);
      button.click();
      await wait(() => get('.setup-body [role="alert"]')?.textContent.includes('Runtime changes disabled during testing') && !action(label).disabled, label);
    }
    console.log('Missing Hermes setup and protected installer actions passed');
    const next = () => get('.setup-actions button[type="submit"]');
    const enter = async value => {
      const input = get('.setup-body input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(() => !next().disabled, 'form validation');
      next().click();
    };
    window.fetch = async (url, init) => {
      if (url === '/api/desktop/providers') return Response.json({ codex: false, claude: connected });
      if (String(url).startsWith('/api/hermes/status')) return Response.json({
        runtime: { running: true, state: 'running' },
        auth: { anthropic: { authenticated: connected, ready: connected } },
        model: { configured: connected, provider: 'anthropic', default: 'Existing Claude model' }
      });
      return original(url, init);
    };
    try {
      await enter('Smoke Test');
      await wait(() => get('input[placeholder="Acme Robotics"]'), 'organization');
      await enter('Example');
      await wait(() => get('.setup-body input')?.value === 'CEO', 'CEO');
      next().click();
      const retry = () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Check again');
      await wait(() => retry() && get('.provider-card'), 'manual fallback');
      if (get('.provider-card.on') || !next().disabled) throw new Error('Empty setup selected a provider');
      connected = true;
      retry().click();
      await wait(() => get('.provider-card.on')?.textContent.includes('Claude') && !next().disabled && document.body.textContent.includes('Existing Claude model'), 'reused provider');
      if (!get('.provider-card')?.textContent.includes('Claude')) throw new Error('Connected provider is not first');
    } finally {
      window.fetch = original;
    }
  })()`);
  console.log('Desktop provider detection, manual fallback and existing-model selection passed');
}
