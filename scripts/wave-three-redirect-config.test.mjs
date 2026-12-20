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
      [
        'scripts/active-app-mounts.mjs',
        '--render-redirect',
        '--no-preimage-check',
      ],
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
      [
        'scripts/active-app-mounts.mjs',
        '--render-redirect',
        '--no-preimage-check',
      ],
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

  // New declarations cannot omit status or jump to 301 without QA evidence.
  const omitted = render({ service: 'tuturuuu-chat' });
  assert.equal(omitted.status, 1);
  assert.match(omitted.stderr, /Missing status in .*chat\.json/u);

  const unverifiedPermanent = render({
    service: 'tuturuuu-chat',
    status: '301',
  });
  assert.equal(unverifiedPermanent.status, 1);
  assert.match(
    unverifiedPermanent.stderr,
    /Missing promotion\.qaEvidenceId for 301 status/u
  );

  const canaryWithPromotion = render({
    service: 'tuturuuu-chat',
    status: '307',
    promotion: { qaEvidenceId: 'QA-20261220-CHAT-001' },
  });
  assert.equal(canaryWithPromotion.status, 1);
  assert.match(
    canaryWithPromotion.stderr,
    /Unexpected promotion record for 307 status/u
  );

  const promoted = render({
    service: 'tuturuuu-chat',
    status: '301',
    promotion: {
      qaEvidenceId: 'QA-20261220-CHAT-001',
      reviewedHead: 'dc05d3915214b26b6a0eaae23abeba0a9439cd78',
    },
  });
  assert.equal(promoted.status, 0, promoted.stderr);
  assert.equal(
    JSON.parse(promoted.stdout).vars.CHAT_LEGACY_REDIRECT_STATUS,
    '301'
  );

  const invalid = render({ service: 'tuturuuu-chat', status: '302' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid legacy redirect status/u);
});

test('redirect rendering refuses a declaration that rebinds a serving app', (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'redirect-rebind-'));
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
  const fragment = join(fixture, 'apps/gateway/redirect-apps/learn.json');
  mkdirSync(dirname(fragment), { recursive: true });
  const render = (declaration) => {
    writeFileSync(fragment, JSON.stringify(declaration));
    return spawnSync(
      process.execPath,
      [
        'scripts/active-app-mounts.mjs',
        '--render-redirect',
        '--no-preimage-check',
      ],
      { cwd: fixture, encoding: 'utf8' }
    );
  };

  const same = render({ service: 'tuturuuu-learn' });
  assert.equal(same.status, 0, same.stderr);
  const output = JSON.parse(same.stdout);
  assert.deepEqual(
    output.services.filter(({ binding }) => binding === 'APP_LEARN'),
    [{ binding: 'APP_LEARN', service: 'tuturuuu-learn' }]
  );
  assert.equal(
    output.vars.SUBDOMAIN_REDIRECT_APPS.split(',').filter(
      (app) => app === 'learn'
    ).length,
    1
  );

  const other = render({ service: 'tuturuuu-other' });
  assert.equal(other.status, 1);
  assert.match(other.stderr, /Conflicting APP_LEARN legacy redirect binding/u);

  // Learn serves at the Worker's 301 default; a declaration cannot move it.
  const demoted = render({ service: 'tuturuuu-learn', status: '307' });
  assert.equal(demoted.status, 1);
  assert.match(demoted.stderr, /Conflicting LEARN_LEGACY_REDIRECT_STATUS/u);
  const explicit = render({ service: 'tuturuuu-learn', status: '301' });
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.equal(
    JSON.parse(explicit.stdout).vars.LEARN_LEGACY_REDIRECT_STATUS,
    undefined
  );

  // A committed status variable wins over a new host's declaration.
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const config = parseJsonc(readFileSync(configPath, 'utf8'));
  config.vars.CHAT_LEGACY_REDIRECT_STATUS = '301';
  writeFileSync(configPath, JSON.stringify(config));
  const chat = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  writeFileSync(
    chat,
    JSON.stringify({ service: 'tuturuuu-chat', status: '307' })
  );
  const conflict = spawnSync(
    process.execPath,
    [
      'scripts/active-app-mounts.mjs',
      '--render-redirect',
      '--no-preimage-check',
    ],
    { cwd: fixture, encoding: 'utf8' }
  );
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /Conflicting CHAT_LEGACY_REDIRECT_STATUS/u);
});

test('redirect rendering refuses stale status vars, orphan vars, extra keys and unregistered files', (t) => {
  const fixture = mkdtempSync(join(tmpdir(), 'redirect-stale-'));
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
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const baseConfig = parseJsonc(readFileSync(configPath, 'utf8'));
  const render = () =>
    spawnSync(
      process.execPath,
      [
        'scripts/active-app-mounts.mjs',
        '--render-redirect',
        '--no-preimage-check',
      ],
      { cwd: fixture, encoding: 'utf8' }
    );

  // Explicit 301 on a new declared app requires a valid QA promotion record.
  const chatPath = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  mkdirSync(dirname(chatPath), { recursive: true });
  writeFileSync(
    chatPath,
    JSON.stringify({
      service: 'tuturuuu-chat',
      status: '301',
      promotion: { qaEvidenceId: 'QA-20261220-CHAT-001' },
    })
  );
  const explicit301 = render();
  assert.equal(explicit301.status, 0, explicit301.stderr);
  assert.equal(
    JSON.parse(explicit301.stdout).vars.CHAT_LEGACY_REDIRECT_STATUS,
    '301'
  );

  // Stale 307 var in committed config when promoting to 301 must fail.
  writeFileSync(
    configPath,
    JSON.stringify({
      ...baseConfig,
      vars: { ...baseConfig.vars, CHAT_LEGACY_REDIRECT_STATUS: '307' },
    })
  );
  const stale307 = render();
  assert.equal(stale307.status, 1);
  assert.match(stale307.stderr, /Stale CHAT_LEGACY_REDIRECT_STATUS=307/u);

  // Orphan status var for an unlisted app must fail.
  rmSync(chatPath);
  writeFileSync(
    configPath,
    JSON.stringify({
      ...baseConfig,
      vars: { ...baseConfig.vars, GHOST_LEGACY_REDIRECT_STATUS: '307' },
    })
  );
  const orphanVar = render();
  assert.equal(orphanVar.status, 1);
  assert.match(
    orphanVar.stderr,
    /Stale GHOST_LEGACY_REDIRECT_STATUS for unlisted legacy redirect app ghost/u
  );

  // Invalid committed status var must fail.
  writeFileSync(
    configPath,
    JSON.stringify({
      ...baseConfig,
      vars: { ...baseConfig.vars, TASKS_LEGACY_REDIRECT_STATUS: '302' },
    })
  );
  const invalidCommitted = render();
  assert.equal(invalidCommitted.status, 1);
  assert.match(
    invalidCommitted.stderr,
    /Invalid legacy redirect status for TASKS_LEGACY_REDIRECT_STATUS/u
  );

  // Restore clean committed config and test unexpected keys + unregistered fragment.
  writeFileSync(configPath, JSON.stringify(baseConfig));
  writeFileSync(
    chatPath,
    JSON.stringify({ service: 'tuturuuu-chat', status: '307', extra: true })
  );
  const extraKey = render();
  assert.equal(extraKey.status, 1);
  assert.match(extraKey.stderr, /Unexpected keys in .*chat\.json: extra/u);

  rmSync(chatPath);
  const ghostPath = join(fixture, 'apps/gateway/redirect-apps/ghost.json');
  writeFileSync(
    ghostPath,
    JSON.stringify({ service: 'tuturuuu-ghost', status: '307' })
  );
  const unregistered = render();
  assert.equal(unregistered.status, 1);
  assert.match(
    unregistered.stderr,
    /Unregistered legacy redirect declaration ghost\.json/u
  );
});
