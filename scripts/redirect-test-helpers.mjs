import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REDIRECT_CONFIG,
  REDIRECT_LIVE_PREIMAGE,
} from './active-app-mounts.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const repoPin = JSON.parse(readFileSync(REDIRECT_LIVE_PREIMAGE, 'utf8'));

export function setupFixture(
  t,
  prefix,
  { copyConfig = true, initGit = false } = {}
) {
  const fixture = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const files = [
    'scripts/active-app-mounts.mjs',
    'scripts/redirect-preimage.mjs',
    'scripts/apex-migration.mjs',
    'packages/utils/src/app-mounts.ts',
    'packages/utils/src/legacy-redirect-defaults.mjs',
    ...(copyConfig ? [relative(root, REDIRECT_CONFIG)] : []),
  ];
  for (const path of files) {
    mkdirSync(dirname(join(fixture, path)), { recursive: true });
    cpSync(join(root, path), join(fixture, path));
  }
  let headSha = null;
  if (initGit) {
    execFileSync('git', ['init', '-q'], { cwd: fixture });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-q',
        '-m',
        'fixture base',
      ],
      { cwd: fixture }
    );
    headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture,
      encoding: 'utf8',
    }).trim();
  }
  return { fixture, headSha };
}

export function writePreimage(fixture, reviewedAdditions, pinOverrides = {}) {
  const pinPath = join(fixture, 'apps/gateway/redirect-live-preimage.json');
  mkdirSync(dirname(pinPath), { recursive: true });
  writeFileSync(
    pinPath,
    JSON.stringify({
      ...repoPin,
      ...pinOverrides,
      vars: {
        ...repoPin.vars,
        ...(pinOverrides.vars ?? {}),
      },
      services: pinOverrides.services ?? repoPin.services,
      reviewedAdditions: {
        reason: 'Test fixture reviewed additions.',
        ...reviewedAdditions,
      },
    })
  );
}

export function writeQaReceipt(fixture, id, receipt) {
  const receiptPath = join(fixture, `apps/gateway/redirect-qa/${id}.json`);
  mkdirSync(dirname(receiptPath), { recursive: true });
  const raw = JSON.stringify(receipt, null, 2);
  writeFileSync(receiptPath, raw);
  return createHash('sha256').update(raw).digest('hex');
}

export function runRender(fixture, extraArgs = []) {
  return spawnSync(
    process.execPath,
    ['scripts/active-app-mounts.mjs', '--render-redirect', ...extraArgs],
    { cwd: fixture, encoding: 'utf8' }
  );
}
