import test from 'node:test';
import assert from 'node:assert/strict';
import { connectedProviders } from '../src/providerConfig.ts';
import type { HermesStatus } from '../src/api.ts';

const auth = (authenticated: boolean) => ({ credentialPresent: authenticated, oauthPresent: false, apiKeyPresent: authenticated, authenticated, ready: authenticated });
const status = (signedIn: string[]): HermesStatus => ({
  runtime: { state: 'running', running: true },
  model: { configured: true, provider: 'anthropic', default: 'claude-opus-5-5' },
  auth: Object.fromEntries(['openai-codex', 'anthropic', 'openai-api'].map(id => [id, auth(signedIn.includes(id))])),
});

test('only connected providers are offered', () => {
  assert.deepEqual(connectedProviders(status(['anthropic'])).map(p => p.id), ['anthropic']);
  assert.deepEqual(connectedProviders(status(['anthropic', 'openai-codex'])).map(p => p.id), ['openai-codex', 'anthropic']);
});

test('the current provider stays listed even when it is not connected', () => {
  assert.deepEqual(connectedProviders(status(['anthropic']), 'openai-api').map(p => p.id), ['anthropic', 'openai-api']);
  assert.deepEqual(connectedProviders(null, 'anthropic').map(p => p.id), ['anthropic']);
});
