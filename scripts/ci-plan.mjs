import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_OUTPUT: output } = process.env;
const pr = event === 'pull_request';
const manual = event === 'workflow_dispatch';
const macOnly = ref === 'refs/heads/test/desktop-macos';
const installers = manual || macOnly || ref === 'refs/heads/test/desktop-beta';
const files = pr ? execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'],
  { encoding: 'utf8' }).split('\0').filter(Boolean) : [];
const code = files.filter(file => !/^(docs\/|[^/]+\.md$|(?:app|service)\/README\.md$)/.test(file));
const docsOnly = pr && files.length > 0 && !code.length;
const packaged = installers || code.some(file => !/^(app|service)\//.test(file));
const live = manual || macOnly || code.some(file => [
  'service/src/hermes.js', 'service/src/hermesHost.js', 'service/src/orgSeats.js',
  'service/src/waypoint_github.py', 'service/src/kanban.js', 'service/src/config.js',
  'service/src/onboardingSkill.js', 'service/scripts/live-check.mjs',
  'desktop/src/hermesSetup.ts', 'scripts/ci-plan.mjs',
  '.github/workflows/check.yml', '.github/workflows/live.yml',
].includes(file));
const os = macOnly ? ['macos-latest']
  : packaged ? ['ubuntu-22.04', 'windows-latest', 'macos-latest']
  : code.some(file => file.startsWith('app/')) ? ['windows-latest'] : ['ubuntu-22.04'];

if (docsOnly) execFileSync('git', ['-c', 'core.whitespace=-blank-at-eol,-blank-at-eof', 'diff', '--check', 'HEAD^1', 'HEAD'], { stdio: 'inherit' });
for (const [key, value] of Object.entries({ docsOnly, os, packaged, installers, live, macOnly })) {
  const line = key + '=' + JSON.stringify(value);
  console.log(line);
  appendFileSync(output, line + '\n');
}
