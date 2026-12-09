import { useEffect, useRef, useState } from 'react';
import { api, type HermesLogin, type HermesStatus } from '../api';
import { isActiveLogin, isMissingLoginError, shouldClearLoginPrompt } from '../connectorsModel';
import { providerReadiness } from '../providerConfig';
import type { Provider } from '../settingsModel';
import { Reveal } from './Reveal';
import { ProviderMark } from './ProviderMark';
import { errorText, runtimeHealth } from '../runtimeHealth';
import { StartCeoButton } from './RuntimeBanner';
import { useStore } from '../store';

export type ProviderChoice = 'codex' | 'claude';

const CHOICES: { id: ProviderChoice; name: string; subscription: Provider; apiKey: Provider; flow: 'device' | 'authorization-code' }[] = [
  { id: 'codex', name: 'Codex', subscription: 'openai-codex', apiKey: 'openai-api', flow: 'device' },
  { id: 'claude', name: 'Claude', subscription: 'anthropic', apiKey: 'anthropic', flow: 'authorization-code' },
];

export function connectedProvider(status: HermesStatus | null, choice: ProviderChoice | null, apiKeyMode: boolean): Provider | null {
  const option = CHOICES.find(c => c.id === choice);
  if (!option) return null;
  const provider = apiKeyMode ? option.apiKey : option.subscription;
  return providerReadiness(status, provider).on ? provider : null;
}

export function ProviderConnect({ onChange, ceoName }: { onChange: (provider: Provider | null) => void; ceoName: string }) {
  const [status, setStatus] = useState<HermesStatus | null>(null);
  const [choice, setChoice] = useState<ProviderChoice | null>(null);
  const [apiKeyMode, setApiKeyMode] = useState(false);
  const [login, setLogin] = useState<HermesLogin | null>(null);
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [finishing, setFinishing] = useState(false);
  const statusRequest = useRef(0);

  const loadStatus = async (fresh = false) => {
    const request = ++statusRequest.current;
    try {
      const next = await api.hermesStatus({ freshAuth: fresh });
      if (request === statusRequest.current) setStatus(next);
    } catch (e) { if (request === statusRequest.current) setError(errorText(e)); }
    finally { if (request === statusRequest.current) setFinishing(false); }
  };

  useEffect(() => { void loadStatus(true); }, []);
  useEffect(() => {
    if (status?.runtime.running) return;
    const timer = window.setInterval(() => void loadStatus(true), 3000);
    return () => window.clearInterval(timer);
  }, [status?.runtime.running]);
  useEffect(() => { onChange(connectedProvider(status, choice, apiKeyMode)); }, [status, choice, apiKeyMode]);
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

  const option = CHOICES.find(c => c.id === choice);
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
    if (id === choice) return;
    setChoice(id); setApiKeyMode(false); setLogin(null); setCode(''); setKey(''); setError('');
  };
  const signIn = () => option && run('login', async () => { setCode(''); setLogin(await api.startLogin(option.subscription, option.flow)); });
  const submitCode = () => login && code.trim() && run('code', async () => { applyLogin(await api.submitLoginCode(login.provider, login.id, code.trim())); await loadStatus(true); });
  const saveKey = () => provider && key.trim() && run('key', async () => { await api.saveApiKey(provider, key.trim()); setKey(''); setFinishing(true); await loadStatus(true); });
  const waiting = Boolean(busy) || finishing || isActiveLogin(login);
  const optionName = option?.name;

  return (
    <div className="stack">
      <div className="provider-cards">
        {CHOICES.map(c => {
          const connected = providerReadiness(status, c.subscription).on || providerReadiness(status, c.apiKey).on;
          const chosen = choice === c.id;
          const sub = chosen && ready ? `${ceoName}'s model` : connected ? 'Connected' : chosen && apiKeyMode ? 'API key' : 'Subscription';
          return (
            <button key={c.id} type="button" className={'provider-card' + (chosen ? ' on' : '')} aria-pressed={chosen} disabled={waiting && !chosen} onClick={() => pick(c.id)}>
              {chosen && <span className="provider-card-check" aria-hidden="true">✓</span>}
              <ProviderMark kind={c.id} />
              <span className="provider-card-name">{c.name}</span>
              <span className="provider-card-sub">{sub}</span>
            </button>
          );
        })}
      </div>

      <Reveal show={Boolean(option && ready)}>
        <div role="status" className="provider-choice-note">{ceoName} will use {optionName}. You can change this later in Settings.</div>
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
            <button type="button" className="btn btn-primary" style={{ width: '100%' }} disabled={!!busy} onClick={() => void signIn()}>{busy === 'login' ? 'Opening…' : `Sign in to ${option?.name}`}</button>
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
              <input className="input" type="password" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void submitCode(); } }} placeholder="Authorization code" style={{ flex: 1, minWidth: 0 }} />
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
              <input className="input" type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void saveKey(); } }} placeholder={`${option?.name === 'Codex' ? 'OpenAI' : 'Anthropic'} API key`} style={{ flex: 1, minWidth: 0 }} disabled={!running} />
              <button type="button" className="btn btn-primary" disabled={!running || !key.trim() || !!busy} onClick={() => void saveKey()}>{busy === 'key' ? 'Saving…' : 'Save'}</button>
            </div>
          </Reveal>
          <Reveal show>
            <button type="button" className="link-btn" onClick={() => { setApiKeyMode(v => !v); setLogin(null); setCode(''); setKey(''); setError(''); }}>{apiKeyMode ? 'Use my subscription' : 'I have an API key'}</button>
          </Reveal>
        </div>
      </Reveal>
      <Reveal show={Boolean(error)}>
        <div role="alert" style={{ fontSize: 12.5, color: 'var(--text)' }}>{error}</div>
      </Reveal>
    </div>
  );
}
