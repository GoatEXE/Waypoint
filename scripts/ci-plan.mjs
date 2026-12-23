import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_HEAD_REF: branch, GITHUB_OUTPUT: output } = process.env;
const pr = event === 'pull_request';
const manual = event === 'workflow_dispatch';
const macOnly = ref === 'refs/heads/test/desktop-macos';
const installers = manual || macOnly || ref === 'refs/heads/test/desktop-beta';
const files = pr ? execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'],
  { encoding: 'utf8' }).split('\0').filter(Boolean) : [];
const code = files.filter(file => !/^(docs\/|[^/]+\.md$|(?:app|service)\/README\.md$)/.test(file));
const docsOnly = pr && files.length > 0 && !code.length;
const macChange = pr && !docsOnly && (
  branch?.startsWith('macos/') ||
  code.some(file => /(^|[./_-])(mac(os)?|darwin)([./_-]|$)|\.(icns|plist|entitlements)$/i.test(file)) ||
  /\b(mac|macos|darwin|dmg|notarize|codesign)\b/i.test(execFileSync('git', [
    'diff', '--no-color', '--no-renames', 'HEAD^1', 'HEAD', '--',
    'app/src', 'desktop', 'service/src', 'scripts', ':!scripts/ci-plan.mjs',
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })) ||
  (code.includes('package.json') && macBuild('HEAD^1') !== macBuild('HEAD'))
);
function macBuild(revision) {
  const { build } = JSON.parse(execFileSync('git', ['show', revision + ':package.json'], { encoding: 'utf8' }));
  return JSON.stringify([build?.mac, build?.dmg, build?.pkg]);
}
const packaged = installers || macChange || code.some(file => !/^(app|service)\//.test(file));
const live = installers || macChange || code.some(file => [
  'service/src/hermes.js', 'service/src/hermesHost.js', 'service/src/orgSeats.js',
  'service/src/waypoint_github.py', 'service/src/kanban.js', 'service/src/config.js',
  'service/src/onboardingSkill.js', 'service/scripts/live-check.mjs',
  'desktop/src/hermesSetup.ts', 'scripts/ci-plan.mjs',
  '.github/workflows/check.yml', '.github/workflows/live.yml',
].includes(file));
const os = macOnly ? ['macos-latest'] : ['ubuntu-22.04'];
if (!macOnly && (pr || installers)) os.push('windows-latest');
if (!macOnly && (macChange || installers)) os.push('macos-latest');
const liveOs = os.map(runner => runner === 'ubuntu-22.04' ? 'ubuntu-latest' : runner);

if (docsOnly) execFileSync('git', ['-c', 'core.whitespace=-blank-at-eol,-blank-at-eof', 'diff', '--check', 'HEAD^1', 'HEAD'], { stdio: 'inherit' });
for (const [key, value] of Object.entries({ docsOnly, os, packaged, installers, live, liveOs })) {
  const line = key + '=' + JSON.stringify(value);
  console.log(line);
  appendFileSync(output, line + '\n');
}
