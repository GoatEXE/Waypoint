import test from 'node:test';
import assert from 'node:assert/strict';
import { connectedProviders, onboardingOptions } from '../src/providerConfig.ts';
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

test('no detected tools keeps manual setup and installed tools alone never count as ready', () => {
  const empty = onboardingOptions(null, { codex: false, claude: false });
  assert.equal(empty.suggested, null);
  assert.deepEqual(empty.options.map(c => c.id), ['codex', 'claude']);
  const installed = onboardingOptions(status([]), { codex: false, claude: true });
  assert.equal(installed.suggested.id, 'claude');
  assert.equal(installed.suggested.ready, false);
  assert.equal(onboardingOptions(status([]), { codex: true, claude: true }).suggested, null);
});

test('verified Hermes connections take precedence and an existing model wins ties', () => {
  const found = { codex: true, claude: false };
  const existing = status(['anthropic', 'openai-codex']);
  assert.equal(onboardingOptions(existing, found).suggested.id, 'claude');
  existing.model.configured = false;
  assert.equal(onboardingOptions(existing, found).suggested, null);
  assert.equal(onboardingOptions(status(['anthropic']), found).suggested.id, 'claude');
  const codex = status(['openai-codex']);
  assert.equal(onboardingOptions(codex, found).suggested.id, 'codex');
  codex.runtime.running = false;
  assert.equal(onboardingOptions(codex, found).suggested.ready, false);
});

test('API billing is never selected automatically unless already configured', () => {
  const found = { codex: true, claude: true };
  const saved = status(['openai-api']);
  assert.equal(onboardingOptions(saved, found).suggested, null);
  assert.equal(onboardingOptions(saved, found).options[0].useKey, true);
  saved.model.provider = 'openai-api';
  assert.equal(onboardingOptions(saved, found).suggested.useKey, true);
});
