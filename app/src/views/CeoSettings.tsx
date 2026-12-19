import { useEffect, useMemo, useRef, useState } from 'react';
import type { SeatSection } from '../routes';
import { useNavigate } from 'react-router-dom';
import { api, type HermesModelCatalog, type HermesModelOption, type HermesModelProviderCatalog, type HermesStatus } from '../api';
import { RECOMMENDED_MODELS, connectedProviders } from '../providerConfig';
import { ceoNameOf } from '../orgModel';
import { applySavedModelIfClean, DEFAULTS, defaultModelForProvider as defaultCatalogModelForProvider, type ModelState, type Provider } from '../settingsModel';
import { errorText, runtimeHealth } from '../runtimeHealth';
import { StartCeoButton } from '../components/RuntimeBanner';
import { HermesPortalLink } from '../components/HermesPortalLink';
import { useStore } from '../store';

const CUSTOM = '__custom__';

function providerCatalog(catalog: HermesModelCatalog | null, provider: Provider): HermesModelProviderCatalog | undefined {
  return catalog?.providers.find(p => p.id === provider);
}
function isCodexLongContextVariant(id: string) {
  return id.toLowerCase().endsWith('-900k');
}
function optionLabel(option: HermesModelOption, _provider: Provider) {
  return option.name || option.id;
}
function catalogRecommendedModels(models: HermesModelOption[], provider: Provider) {
  const byId = new Map(models.map(m => [m.id, m]));
  const recommended = RECOMMENDED_MODELS[provider].map(id => byId.get(id)).filter((m): m is HermesModelOption => Boolean(m));
  if (recommended.length) return recommended;
  return models.filter(m => provider !== 'openai-codex' || !isCodexLongContextVariant(m.id)).slice(0, 4);
}
function defaultModelForProvider(provider: Provider, catalogProvider?: HermesModelProviderCatalog) {
  return defaultCatalogModelForProvider(provider, catalogProvider, RECOMMENDED_MODELS[provider]);
}

function CeoName({ saved }: { saved: string }) {
  const { saveOrganization, flash } = useStore();
  const [name, setName] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    try {
      await saveOrganization({ ceoName: name.trim() });
      flash('CEO name saved');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  }
  return <div className="stack" style={{ gap: 8 }}>
    <label className="field">CEO name
      <input className="input" value={name} maxLength={40} disabled={busy} onChange={e => setName(e.target.value)} />
    </label>
    <div><button className="btn btn-ghost" disabled={busy || !name.trim() || name.trim() === saved} onClick={save}>Save name</button></div>
    {error && <div role="alert">{error}</div>}
  </div>;
}

export function CeoSettings({ section }: { section: SeatSection }) {
  const nav = useNavigate();
  const { state: appState } = useStore();
  const [status, setStatus] = useState<HermesStatus | null>(null);
  const [catalog, setCatalog] = useState<HermesModelCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [model, setModel] = useState<ModelState>({ provider: 'openai-codex', default: DEFAULTS['openai-codex'].default, base_url: '', api_mode: DEFAULTS['openai-codex'].api_mode });
  const [advanced, setAdvanced] = useState(false);
  const [customMode, setCustomMode] = useState(false);
  const [showAllModels, setShowAllModels] = useState(false);
  const catalogRequest = useRef(0);
  const statusRequest = useRef(0);
  const modelRevision = useRef(0);
  const modelDirty = useRef(false);

  const markModelDirty = () => { modelDirty.current = true; modelRevision.current += 1; };
  const loadCatalog = async (options: { refresh?: boolean } = {}) => {
    const request = ++catalogRequest.current;
    setCatalogLoading(true); setCatalogError('');
    try {
      const next = await api.hermesModelCatalog(undefined, options);
      if (request === catalogRequest.current) setCatalog(next);
    } catch (e) {
      if (request === catalogRequest.current) setCatalogError('Could not refresh models. Try again.');
    } finally {
      if (request === catalogRequest.current) setCatalogLoading(false);
    }
  };
  const loadStatus = async (options: { freshAuth?: boolean } = {}) => {
    const request = ++statusRequest.current;
    try {
      const s = await api.hermesStatus(options);
      if (request !== statusRequest.current) return;
      setStatus(s);
      setModel(current => {
        const next = applySavedModelIfClean(current, s, modelDirty.current);
        if (next !== current) setCustomMode(false);
        return next;
      });
      setError('');
    } catch (e) { if (request === statusRequest.current) setError(errorText(e)); }
  };
  useEffect(() => { loadCatalog(); }, []);
  useEffect(() => { if (!appState.runtime.starting) void loadStatus({ freshAuth: true }); }, [appState.runtime.starting]);

  const currentCatalog = providerCatalog(catalog, model.provider);
  const listedModels = currentCatalog?.models || [];
  const shortlistModels = catalogRecommendedModels(listedModels, model.provider);
  const visibleModels = showAllModels ? listedModels : shortlistModels;
  const modelIsVisible = visibleModels.some(m => m.id === model.default);
  const showCurrentOption = !customMode && Boolean(model.default) && !modelIsVisible;
  const modelSelectValue = customMode ? CUSTOM : model.default;

  const runtimeSummary = useMemo(() => {
    const health = runtimeHealth(status, null, Boolean(status || error));
    return { canStart: !status?.runtime.running && health.canStart };
  }, [status, error]);
  const providers = connectedProviders(status, status?.model.provider || model.provider);
  const ceoName = ceoNameOf(appState.org.organization);
  const saved = status?.model;
  const modelChanged = !saved?.configured || saved.provider !== model.provider || saved.default !== model.default || (saved.base_url || '') !== model.base_url || (saved.api_mode || DEFAULTS[model.provider]?.api_mode || '') !== model.api_mode;
  const saveModelSettings = async () => {
    const savedRevision = modelRevision.current;
    setBusy('model'); setError('');
    try {
      const saved = await api.saveModel(model);
      if (savedRevision === modelRevision.current) {
        const provider = saved.model.provider as Provider;
        modelDirty.current = false;
        setModel({ provider, default: saved.model.default, base_url: saved.model.base_url || '', api_mode: saved.model.api_mode || DEFAULTS[provider].api_mode });
        setCustomMode(false);
      }
      await loadStatus();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  };
  const switchProvider = (provider: Provider) => {
    const cat = providerCatalog(catalog, provider);
    const fallback = DEFAULTS[provider];
    markModelDirty();
    setCustomMode(false);
    setShowAllModels(false);
    setModel(m => ({ ...m, provider, default: defaultModelForProvider(provider, cat), api_mode: cat?.api_mode || fallback.api_mode, base_url: '' }));
  };

  return (
    <div hidden={section !== 'overview' && section !== 'model'}>
      {error && <div className="card" role="alert" style={{ padding: 12, borderColor: 'var(--border-6)', color: 'var(--text)' }}>{error}</div>}

      <section className="card stack" style={{ padding: 16, gap: 14 }} aria-label="CEO">
        <div style={{ display: section === 'overview' ? 'grid' : 'none', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={providerIconStyle}>CEO</div>
            <h2 style={{ ...cardTitleStyle, flex: 1, minWidth: 0 }} className="ellipsis">{ceoName}</h2>
            {runtimeSummary.canStart && <StartCeoButton className="btn btn-primary" />}
            {status?.runtime.running && <HermesPortalLink target="ceo" label="Open Hermes console" />}
          </div>
          <CeoName key={ceoName} saved={ceoName} />
          {appState.runtime.startError && <div role="alert" className="form-error">{appState.runtime.startError}</div>}
        </div>
        {section === 'model' && <>
          {status && !providers.length ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>No provider is connected.</span>
              <button className="btn btn-ghost" onClick={() => nav('/settings/connectors')}>Open Connectors</button>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 10 }}>
              <label className="stack" style={labelStyle}>Provider
                <select value={model.provider} onChange={e => switchProvider(e.target.value as Provider)} style={inputStyle} disabled={busy === 'model'}>{providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              </label>
              <label className="stack" style={labelStyle}>Model
                <select value={modelSelectValue} onChange={e => { markModelDirty(); if (e.target.value !== CUSTOM) { setCustomMode(false); setModel(m => ({ ...m, default: e.target.value })); } else { setCustomMode(true); setAdvanced(true); } }} style={inputStyle} disabled={busy === 'model' || (catalogLoading && !listedModels.length)}>
                  {showCurrentOption && <option value={model.default}>{model.default}</option>}
                  {visibleModels.map(m => <option key={m.id} value={m.id}>{optionLabel(m, model.provider)}</option>)}
                  <option value={CUSTOM}>Custom model…</option>
                </select>
              </label>
              {advanced && <label className="stack" style={labelStyle}>Custom model
                <input value={model.default} onChange={e => { markModelDirty(); setModel(m => ({ ...m, default: e.target.value })); }} style={inputStyle} placeholder="provider model id" disabled={busy === 'model'} />
              </label>}
              {advanced && <label className="stack" style={labelStyle}>API mode
                <input value={model.api_mode} onChange={e => { markModelDirty(); setModel(m => ({ ...m, api_mode: e.target.value })); }} style={inputStyle} placeholder="optional" disabled={busy === 'model'} />
              </label>}
              {advanced && <label className="stack" style={labelStyle}>Base URL
                <input value={model.base_url} onChange={e => { markModelDirty(); setModel(m => ({ ...m, base_url: e.target.value })); }} style={inputStyle} placeholder="optional" disabled={busy === 'model'} />
              </label>}
            </div>
          )}
          {(!status || providers.length > 0) && <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" disabled={!!busy || !modelChanged} onClick={saveModelSettings}>{busy === 'model' ? 'Saving…' : 'Save'}</button>
            <button className="btn btn-ghost" disabled={!listedModels.length} onClick={() => setShowAllModels(v => !v)}>{showAllModels ? 'Recommended models' : 'All models'}</button>
            <button className="btn btn-ghost" onClick={() => setAdvanced(v => !v)}>{advanced ? 'Hide advanced' : 'Advanced'}</button>
            {advanced && <button className="btn btn-ghost" disabled={catalogLoading} onClick={() => loadCatalog({ refresh: true })}>Refresh models</button>}
            {catalogError && <span role="alert" style={{ fontSize: 12, color: 'var(--text)' }}>{catalogError}</span>}
          </div>}
        </>}
      </section>
    </div>
  );
}

const inputStyle = { background: 'var(--well)', border: '1px solid var(--border-3)', borderRadius: 7, color: 'var(--text)', padding: '8px 10px', font: '400 12.5px var(--mono)' } as const;
const labelStyle = { gap: 6, fontSize: 12, color: 'var(--muted)' } as const;
const cardTitleStyle = { margin: 0, fontSize: 14, fontWeight: 600 } as const;
const providerIconStyle = { width: 34, height: 34, borderRadius: 10, border: '1px solid var(--border-3)', background: 'var(--hover)', display: 'flex', alignItems: 'center', justifyContent: 'center', font: '600 11px var(--mono)', color: 'var(--text-4)' } as const;
