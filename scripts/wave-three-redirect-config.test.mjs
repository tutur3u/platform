import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseJsonc, REDIRECT_CONFIG } from './active-app-mounts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('redirect rendering refuses a live host with no service binding', (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'redirect-binding-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const path of [
    'scripts/active-app-mounts.mjs',
    'scripts/apex-migration.mjs',
    'packages/utils/src/app-mounts.ts',
  ]) {
    mkdirSync(dirname(join(fixture, path)), { recursive: true });
    cpSync(join(root, path), join(fixture, path));
  }
  const configPath = relative(root, REDIRECT_CONFIG);
  mkdirSync(dirname(join(fixture, configPath)), { recursive: true });
  const config = parseJsonc(readFileSync(join(root, configPath), 'utf8'));
  config.services = config.services.filter(
    ({ binding }) => binding !== 'APP_LEARN'
  );
  writeFileSync(join(fixture, configPath), JSON.stringify(config));
  const fragment = 'apps/gateway/redirect-apps/learn.json';
  mkdirSync(dirname(join(fixture, fragment)), { recursive: true });
  writeFileSync(join(fixture, fragment), '{}');
  const command = () =>
    spawnSync(
      process.execPath,
      ['scripts/active-app-mounts.mjs', '--render-redirect'],
      { cwd: fixture, encoding: 'utf8' }
    );
  const invalid = command();
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /Missing APP_LEARN legacy redirect binding/u);
  writeFileSync(
    join(fixture, fragment),
    JSON.stringify({ service: 'tuturuuu-learn' })
  );
  const valid = command();
  assert.equal(valid.status, 0, valid.stderr);
  const output = JSON.parse(valid.stdout);
  assert.ok(output.vars.SUBDOMAIN_REDIRECT_APPS.split(',').includes('learn'));
  assert.ok(
    output.services.some(
      ({ binding, service }) =>
        binding === 'APP_LEARN' && service === 'tuturuuu-learn'
    )
  );
});

test('redirect rendering carries a declared app canary status', (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'redirect-status-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  for (const path of [
    'scripts/active-app-mounts.mjs',
    'scripts/apex-migration.mjs',
    'packages/utils/src/app-mounts.ts',
    relative(root, REDIRECT_CONFIG),
  ]) {
    mkdirSync(dirname(join(fixture, path)), { recursive: true });
    cpSync(join(root, path), join(fixture, path));
  }
  const fragment = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  mkdirSync(dirname(fragment), { recursive: true });
  const render = (declaration) => {
    writeFileSync(fragment, JSON.stringify(declaration));
    return spawnSync(
      process.execPath,
      ['scripts/active-app-mounts.mjs', '--render-redirect'],
      { cwd: fixture, encoding: 'utf8' }
    );
  };

  const canary = render({ service: 'tuturuuu-chat', status: '307' });
  assert.equal(canary.status, 0, canary.stderr);
  const output = JSON.parse(canary.stdout);
  assert.ok(output.vars.SUBDOMAIN_REDIRECT_APPS.split(',').includes('chat'));
  assert.equal(output.vars.CHAT_LEGACY_REDIRECT_STATUS, '307');
  assert.deepEqual(
    output.services.filter(({ binding }) => binding === 'APP_CHAT'),
    [{ service: 'tuturuuu-chat', binding: 'APP_CHAT' }]
  );

  const permanent = render({ service: 'tuturuuu-chat' });
  assert.equal(permanent.status, 0, permanent.stderr);
  assert.equal(
    JSON.parse(permanent.stdout).vars.CHAT_LEGACY_REDIRECT_STATUS,
    undefined
  );

  const invalid = render({ service: 'tuturuuu-chat', status: '302' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid legacy redirect status/u);
});
