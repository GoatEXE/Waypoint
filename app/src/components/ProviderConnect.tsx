import { useEffect, useRef, useState } from 'react';
import { api, type HermesLogin, type HermesStatus } from '../api';
import { isActiveLogin, isMissingLoginError, shouldClearLoginPrompt } from '../connectorsModel';
import { authForProvider, CHOICES, onboardingOptions, providerReadiness, type InstalledProviders, type ProviderChoice } from '../providerConfig';
import type { Provider } from '../settingsModel';
import { Reveal } from './Reveal';
import { ProviderMark } from './ProviderMark';
import { errorText, runtimeHealth } from '../runtimeHealth';
import { StartCeoButton } from './RuntimeBanner';
import { DesktopSettings } from './DesktopSettings';
import { useStore } from '../store';

export function connectedProvider(status: HermesStatus | null, choice: ProviderChoice | null, apiKeyMode: boolean): Provider | null {
  const option = CHOICES.find(c => c.id === choice);
  if (!option) return null;
  const provider = apiKeyMode ? option.apiKey : option.subscription;
  return providerReadiness(status, provider).on ? provider : null;
}

export function ProviderConnect({ onChange, ceoName, initial }: { onChange: (provider: Provider | null, configured: boolean) => void; ceoName: string; initial: Provider | null }) {
  const desktop = window.location.protocol === 'waypoint:';
  const [status, setStatus] = useState<HermesStatus | null>(null);
  const [installed, setInstalled] = useState<InstalledProviders>({ codex: false, claude: false });
  const [selected, setChoice] = useState<ProviderChoice | null>(() => CHOICES.find(c => c.subscription === initial || c.apiKey === initial)?.id ?? null);
  const [manualMode, setApiKeyMode] = useState<boolean | null>(initial === 'openai-api' ? true : null);
  const { options, suggested } = onboardingOptions(status, installed);
  const choice = selected ?? suggested?.id ?? null;
  const option = options.find(c => c.id === choice);
  const apiKeyMode = manualMode ?? option?.useKey ?? false;
  const [login, setLogin] = useState<HermesLogin | null>(null);
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [finishing, setFinishing] = useState(false);
  const statusRequest = useRef(0);
  const discovery = useRef(0);
  const [checking, setChecking] = useState(true);

  const detect = async () => {
    if (!desktop) return;
    const request = ++discovery.current;
    try {
      const response = await fetch('/api/desktop/providers', { cache: 'no-store' });
      const result = response.ok ? await response.json() : null;
      if (request === discovery.current) setInstalled({ codex: result?.codex === true, claude: result?.claude === true });
    } catch {
      if (request === discovery.current) setInstalled({ codex: false, claude: false });
    }
  };

  const loadStatus = async (fresh = false) => {
    const request = ++statusRequest.current;
    try {
      const next = await api.hermesStatus({ freshAuth: fresh });
      if (request === statusRequest.current) { setStatus(next); setError(''); }
    } catch (e) { if (request === statusRequest.current) { setStatus(null); setError(errorText(e)); } }
    finally { if (request === statusRequest.current) setFinishing(false); }
  };

  const recheck = async () => {
    setChecking(true);
    setError('');
    await Promise.all([detect(), loadStatus(true)]);
    setChecking(false);
  };
  useEffect(() => { void recheck(); }, []);
  useEffect(() => {
    if (checking || status?.runtime.running) return;
    const timer = window.setInterval(() => void loadStatus(true), 3000);
    return () => window.clearInterval(timer);
  }, [checking, status?.runtime.running]);
  useEffect(() => {
    const ready = connectedProvider(status, choice, apiKeyMode);
    onChange(ready, Boolean(ready && status?.model.configured && status.model.default && status.model.provider === ready));
  }, [status, choice, apiKeyMode, onChange]);
  useEffect(() => {
    if (!isActiveLogin(login)) return;
    const current = login!;
    const check = async () => {
      try { applyLogin(await api.getLogin(current.provider, current.id)); }
      catch (e) { if (isMissingLoginError(e)) setLogin({ ...current, state: 'failed', authUrl: '', userCode: '', message: 'Sign-in expired. Try again.' }); }
    };
    const timer = window.setInterval(() => void check(), 1500);
    const back = () => { if (document.visibilityState === 'visible') void check(); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [login]);

  const provider = option ? (apiKeyMode ? option.apiKey : option.subscription) : null;
  const ready = provider ? providerReadiness(status, provider).on : false;
  const running = Boolean(status?.runtime.running);
  const { state } = useStore();
  const downHealth = runtimeHealth(status, null, true);

  const applyLogin = (next: HermesLogin) => {
    if (shouldClearLoginPrompt(next)) { setLogin(null); setCode(''); setFinishing(true); void loadStatus(true); return; }
    setLogin(next);
  };
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError('');
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(''); }
  };
  const pick = (id: ProviderChoice) => {
    setChoice(id);
    if (id === choice) return;
    setApiKeyMode(null); setLogin(null); setCode(''); setKey(''); setError('');
  };
  const signIn = () => option && run('login', async () => { setChoice(option.id); setApiKeyMode(false); setCode(''); setLogin(await api.startLogin(option.subscription, option.flow)); });
  const submitCode = () => login && code.trim() && run('code', async () => { applyLogin(await api.submitLoginCode(login.provider, login.id, code.trim())); await loadStatus(true); });
  const saveKey = () => provider && key.trim() && run('key', async () => { await api.saveApiKey(provider, key.trim()); setKey(''); setFinishing(true); await loadStatus(true); });
  const waiting = Boolean(busy) || finishing || isActiveLogin(login);
  const optionName = option?.name;
  const signedOut = option && authForProvider(status, option.subscription)?.native?.state === 'logged_out';
  const needsAccess = signedOut && option?.detected;
  const unverified = running && option && !ready && !signedOut && !apiKeyMode && !login;
  const showRetry = !waiting && !checking && !ready && !unverified && (desktop || !status);
  const showOptions = running && option && !ready && !waiting && !checking && !apiKeyMode;

  return (
    <div className="stack">
      {window.waypointDesktop && status?.runtime.state === 'hermes_unavailable' && <DesktopSettings setup />}
      <div className="provider-cards">
        {options.map(c => {
          const chosen = choice === c.id;
          const sub = c.ready ? (c.useKey ? 'API key connected' : 'Connected') : chosen && apiKeyMode ? 'API key' : c.detected ? 'CLI installed' : 'Subscription';
          return (
            <button key={c.id} type="button" className={'provider-card' + (chosen ? ' on' : '')} aria-pressed={chosen} disabled={waiting && !chosen} onClick={() => pick(c.id)}>
              <ProviderMark kind={c.id} size={22} />
              <span className="provider-card-name">{c.name}</span>
              <span className="provider-card-sub">{sub}</span>
            </button>
          );
        })}
      </div>

      <Reveal show={Boolean(option && ready)}>
        <div role="status" className="provider-choice-note">{ceoName} will use {provider === status?.model.provider && status?.model.configured ? status.model.default : optionName}{apiKeyMode ? ' with API billing' : ''}.</div>
        {provider === 'openai-api' && <button type="button" className="link-btn" onClick={() => { setChoice('codex'); setApiKeyMode(false); }}>Use my Codex subscription instead</button>}
      </Reveal>
      <Reveal show={Boolean(option && !ready && finishing)}>
        <div role="status" className="provider-choice-note">Finishing sign-in…</div>
      </Reveal>
      <Reveal show={Boolean(option && !ready && !finishing)}>
        <div className="stack">
          <Reveal show={!running && Boolean(status)}>
            <div className="stack" style={{ gap: 8 }}>
              <div style={{ fontSize: 12.5, color: 'var(--muted)' }}>{downHealth.message} {state.runtime.starting ? 'Starting the CEO. This can take a minute the first time.' : downHealth.next}</div>
              {downHealth.canStart && <StartCeoButton className="btn btn-primary" />}
              {state.runtime.startError && <div role="alert" className="form-error">{state.runtime.startError}</div>}
            </div>
          </Reveal>
          <Reveal show={!apiKeyMode && !login && running}>
            {checking ? <p role="status" className="setup-hint">Checking your {optionName} connection…</p> : <div className="stack" style={{ gap: 10 }}>
              {needsAccess && <p className="setup-lede">Hermes needs separate permission to use {optionName} for Waypoint.</p>}
              {!signedOut && <p role="status" className="setup-lede">Waypoint couldn’t verify your {optionName} connection.</p>}
              {signedOut
                ? <button type="button" className="btn btn-primary lg" disabled={!!busy} onClick={() => void signIn()}>{busy === 'login' ? 'Opening…' : needsAccess ? 'Authorize Waypoint' : 'Sign in to ' + optionName}</button>
                : <button type="button" className="btn btn-primary lg" disabled={waiting} onClick={() => void recheck()}>Check again</button>}
            </div>}
          </Reveal>
          <Reveal show={!apiKeyMode && Boolean(login?.authUrl)}>
            <a className="btn btn-ghost" style={{ display: 'block', textAlign: 'center' }} href={login?.authUrl || '#'} target="_blank" rel="noreferrer">Open {option?.name} sign-in</a>
          </Reveal>
          <Reveal show={!apiKeyMode && Boolean(login?.userCode)}>
            <div className="provider-code mono">{login?.userCode}</div>
          </Reveal>
          <Reveal show={!apiKeyMode && login?.state === 'pending' && !login.requiresCode}>
            <div role="status" style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>Waiting for you to finish signing in…</div>
          </Reveal>
          <Reveal show={!apiKeyMode && Boolean(login?.requiresCode && login.state === 'pending')}>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="input" type="password" aria-label="Authorization code" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void submitCode(); } }} placeholder="Authorization code" style={{ flex: 1, minWidth: 0 }} />
              <button type="button" className="btn btn-primary" disabled={!code.trim() || !!busy} onClick={() => void submitCode()}>{busy === 'code' ? 'Checking…' : 'Submit'}</button>
            </div>
          </Reveal>
          <Reveal show={!apiKeyMode && (login?.state === 'failed' || login?.state === 'cancelled')}>
            <button type="button" className="btn btn-ghost" style={{ width: '100%' }} onClick={() => void signIn()}>Try again</button>
          </Reveal>
          <Reveal show={!apiKeyMode && Boolean(login?.message && login.state !== 'pending')}>
            <div role="status" style={{ fontSize: 12, color: 'var(--muted)' }}>{login?.message}</div>
          </Reveal>
          <Reveal show={apiKeyMode}>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="input" type="password" aria-label={optionName + ' API key'} autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void saveKey(); } }} placeholder={`${option?.name === 'Codex' ? 'OpenAI' : 'Anthropic'} API key`} style={{ flex: 1, minWidth: 0 }} disabled={!running} />
              <button type="button" className="btn btn-primary" disabled={!running || !key.trim() || !!busy} onClick={() => void saveKey()}>{busy === 'key' ? 'Saving…' : 'Save'}</button>
            </div>
          </Reveal>
          {apiKeyMode && <button type="button" className="link-btn" style={{ marginTop: 12 }} disabled={waiting} onClick={() => { setApiKeyMode(false); setKey(''); setError(''); }}>Use my subscription</button>}
        </div>
      </Reveal>
      {showOptions ? (
        <details className="setup-options" key={choice}>
          <summary>Other options</summary>
          <div className="connection-alternatives">
            {unverified && <button type="button" className="link-btn" onClick={() => void signIn()}>Sign in manually</button>}
            <button type="button" className="link-btn" onClick={() => { setChoice(choice); setApiKeyMode(true); setLogin(null); setCode(''); setError(''); }}>Use an API key</button>
            {showRetry && <button type="button" className="link-btn" onClick={() => void recheck()}>Check again</button>}
          </div>
        </details>
      ) : showRetry && <button type="button" className="link-btn" style={{ marginTop: 12 }} onClick={() => void recheck()}>Check again</button>}
      <Reveal show={Boolean(error)}>
        <div role="alert" style={{ fontSize: 12.5, color: 'var(--text)' }}>{error}</div>
      </Reveal>
    </div>
  );
}
