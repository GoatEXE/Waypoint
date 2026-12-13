import type { BrowserWindow } from 'electron';

export async function testProviderSetup(win: BrowserWindow) {
  await win.webContents.executeJavaScript(`(async () => {
    const original = window.fetch;
    const installed = await (await original('/api/desktop/providers')).json();
    if (Object.keys(installed).sort().join(',') !== 'claude,codex' || Object.values(installed).some(value => typeof value !== 'boolean')) throw new Error('Invalid provider discovery result');
    let connected = false;
    let detected = false;
    let state = 'unknown';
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
    const setup = get('.setup-options');
    if (setup.open) throw new Error('Installation options should start collapsed');
    setup.querySelector('summary').click();
    for (const label of ['Install Hermes', 'Choose existing installation']) {
      const button = action(label);
      if (button.disabled || button.type !== 'button') throw new Error('Unavailable onboarding action ' + label);
      button.click();
      await wait(() => get('.setup-body [role="alert"]')?.textContent.includes('Runtime changes disabled during testing') && !action(label).disabled, label);
    }
    console.log('Missing Hermes setup and protected installer actions passed');
    const footer = label => [...document.querySelectorAll('.setup-actions button')].find(button => button.textContent === label && !button.hidden);
    const next = () => get('.setup-actions button[type="submit"]');
    const enter = async value => {
      const input = get('.setup-body input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(() => !next().disabled, 'form validation');
      next().click();
    };
    window.fetch = async (url, init) => {
      if (url === '/api/desktop/providers') return Response.json({ codex: false, claude: detected });
      if (String(url).startsWith('/api/hermes/status')) return Response.json({
        runtime: { running: true, state: 'running' },
        auth: { 'openai-codex': { authenticated: false, native: { state: 'logged_out' } }, anthropic: { authenticated: connected, ready: connected, native: { state } } },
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
      const retry = () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Check again' && !button.closest('[aria-hidden=true]'));
      await wait(() => retry() && get('.provider-card'), 'manual fallback');
      if (get('.provider-card.on') || !next().disabled) throw new Error('Empty setup selected a provider');
      get('.provider-card').click();
      await wait(() => action('Sign in to Codex') && footer('Skip for now'), 'signed-out Codex');
      get('.setup-options summary').click();
      action('Use an API key').click();
      await wait(() => get('input[aria-label="Codex API key"]') && action('Save')?.disabled, 'empty API key');
      action('Use my subscription').click();
      await wait(() => action('Sign in to Codex'), 'return to subscription');
      footer('Skip for now').click();
      await wait(() => footer('Open workspace') && next().hidden, 'skip without a provider');
      footer('Back').click();
      await wait(() => retry() && get('.provider-card') && !get('.provider-card.on'), 'return from team setup');
      detected = true;
      retry().click();
      await wait(() => action('Sign in manually') && retry() && !action('Authorize Waypoint'), 'inconclusive status');
      if (!action('Sign in manually').closest('details:not([open])') || retry().closest('details')) throw new Error('Retry should be the primary action');
      state = 'logged_out';
      retry().click();
      await wait(() => action('Authorize Waypoint') && retry() && next().disabled, 'separate authorization');
      if (!next().hidden || !retry().closest('details:not([open])')) throw new Error('Unexpected secondary action');
      get('.setup-options summary').click();
      await wait(() => retry()?.closest('details[open]') && action('Use an API key'), 'other options');
      connected = true;
      state = 'authenticated';
      retry().click();
      await wait(() => get('.provider-card.on')?.textContent.includes('Claude') && !next().hidden && !next().disabled && document.body.textContent.includes('Existing Claude model'), 'reused provider');
      if (!get('.provider-card')?.textContent.includes('Claude')) throw new Error('Connected provider is not first');
    } finally {
      window.fetch = original;
    }
  })()`);
  console.log('Desktop provider detection, manual fallback and existing-model selection passed');
}
