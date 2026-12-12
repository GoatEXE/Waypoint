import type { HermesStatus } from './api';
import type { Provider } from './settingsModel';

export const PROVIDERS: { id: Provider; name: string; auth: string; note: string; keyFallback?: boolean; loginFlow?: 'device' | 'authorization-code' }[] = [
  { id: 'openai-codex', name: 'OpenAI Codex', auth: 'OpenAI account', note: 'Sign in with your OpenAI account.', loginFlow: 'device' },
  { id: 'anthropic', name: 'Anthropic Claude', auth: 'Claude account or API key', note: 'Sign in with Claude or use an API key.', keyFallback: true, loginFlow: 'authorization-code' },
  { id: 'openai-api', name: 'OpenAI API', auth: 'API key', note: 'Use an OpenAI API key.', keyFallback: true },
];

export const RECOMMENDED_MODELS: Record<Provider, string[]> = {
  'openai-codex': ['gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.3-codex-spark'],
  anthropic: ['claude-opus-5-5', 'claude-fable-5.1', 'claude-sonnet-5', 'claude-opus-5'],
  'openai-api': ['gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-4o'],
};

export function authForProvider(status: HermesStatus | null, provider: Provider) {
  return status?.auth?.[provider] || (provider === 'openai-api' ? status?.auth?.openai : undefined);
}

export function providerReadiness(status: HermesStatus | null, provider: Provider) {
  const auth = authForProvider(status, provider);
  if (!status) return { label: 'Unknown', on: false };
  if (!status.runtime.running) return { label: status.runtime.state === 'hermes_unavailable' ? 'Hermes not installed' : 'Stopped', on: false };
  if (auth?.authenticated) return { label: 'Signed in', on: true };
  if (auth?.credentialPresent) return { label: 'Credential saved', on: false };
  if (auth?.native?.state === 'not_checked') return { label: 'Status not checked', on: false };
  return { label: 'Not connected', on: false };
}

export function connectedProviders(status: HermesStatus | null, keep?: string) {
  return PROVIDERS.filter(p => p.id === keep || providerReadiness(status, p.id).on);
}

export type ProviderChoice = 'codex' | 'claude';
export type InstalledProviders = Record<ProviderChoice, boolean>;
export const CHOICES: { id: ProviderChoice; name: string; subscription: Provider; apiKey: Provider; flow: 'device' | 'authorization-code' }[] = [
  { id: 'codex', name: 'Codex', subscription: 'openai-codex', apiKey: 'openai-api', flow: 'device' },
  { id: 'claude', name: 'Claude', subscription: 'anthropic', apiKey: 'anthropic', flow: 'authorization-code' },
];

export function onboardingOptions(status: HermesStatus | null, installed: InstalledProviders) {
  const current = status?.model.configured && status.model.default ? status.model.provider : '';
  const options = CHOICES.map(option => {
    const subscription = providerReadiness(status, option.subscription).on;
    const key = providerReadiness(status, option.apiKey).on;
    const useKey = key && (option.id === 'codex' ? !subscription || current === option.apiKey : Boolean(status?.auth.anthropic?.apiKeyPresent));
    const ready = subscription || key;
    const configured = ready && current === (useKey ? option.apiKey : option.subscription);
    const detected = installed[option.id];
    const rank = configured ? 3 : ready ? 2 : detected ? 1 : 0;
    return { ...option, ready, configured, detected, useKey, rank };
  }).sort((a, b) => b.rank - a.rank);
  const first = options[0];
  const suggested = first.rank > options[1].rank && (!first.useKey || first.configured) ? first : null;
  return { options, suggested };
}
