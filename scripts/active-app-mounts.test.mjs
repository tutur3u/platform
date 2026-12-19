import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  committedMountBases,
  missingLivePaths,
  parseJsonc,
  pendingWebMounts,
  readCommittedConfig,
  readRedirectConfig,
  readTasksRedirectConfig,
  resolveActiveMounts,
  verifyMountBindings,
} from './active-app-mounts.mjs';

const SCRIPT = fileURLToPath(
  new URL('./active-app-mounts.mjs', import.meta.url)
);
const registry = await import('../packages/utils/src/app-mounts.ts');
// Renamed apps (apps/gateway/src/renamed-app-redirect.ts) redirect their
// legacy host to another product's address and have no mount of their own.
const RENAMED_APPS = new Set(
  [
    ...readFileSync(
      new URL('../apps/gateway/src/renamed-app-redirect.ts', import.meta.url),
      'utf8'
    ).matchAll(/\['([a-z][a-z0-9-]*)', '\/[a-z]/gu),
  ].map((match) => match[1])
);
const config = (paths) => ({ vars: { GATEWAY_MOUNTED_PATHS: paths } });

test('parses the committed JSONC inventory', () => {
  assert.deepEqual(
    parseJsonc('{ // note\n "a": "x//y", /* b */ "c": [1,], }'),
    { a: 'x//y', c: [1] }
  );
});

test('resolves bases and aliases to registered app names', () => {
  const bases = committedMountBases(
    config('/admin,/admin/*,/lms/learn,/meet,/meet/*,/roadmap,/lms,/lms/*')
  );
  assert.deepEqual(bases, [
    '/admin',
    '/lms/learn',
    '/meet',
    '/roadmap',
    '/lms',
  ]);
  assert.deepEqual(resolveActiveMounts(bases, registry), [
    'infra',
    'learn',
    'meet',
  ]);
});

test('never lists a mount without a verify-token route', () => {
  assert.deepEqual(
    resolveActiveMounts(
      ['/admin', '/tools', '/roadmap', '/lms', '/apps'],
      registry
    ),
    ['infra']
  );
});

test('commits the Tasks mount with its subtree and service binding', () => {
  const committed = readCommittedConfig();
  const paths = committed.vars.GATEWAY_MOUNTED_PATHS.split(',');
  assert.ok(paths.includes('/tasks') && paths.includes('/tasks/*'));
  assert.ok(
    committed.services.some(
      (entry) =>
        entry.binding === 'MOUNT_TASKS' && entry.service === 'tuturuuu-tasks'
    )
  );
});

test('lists the Tasks mount without waiting on apex activation', () => {
  assert.deepEqual(
    resolveActiveMounts(
      committedMountBases(config('/admin,/admin/*,/tasks,/tasks/*')),
      registry,
      false
    ),
    ['infra', 'tasks']
  );
});

test('keeps Worlds out of the committed gateway mount while unpublished and gates its Web activation', () => {
  const committed = readCommittedConfig(false);
  const paths = committed.vars.GATEWAY_MOUNTED_PATHS.split(',');
  assert.ok(!paths.includes('/worlds') && !paths.includes('/worlds/*'));
  assert.equal(
    committed.services.find(({ binding }) => binding === 'MOUNT_WORLDS'),
    undefined
  );
  const bases = committedMountBases(
    config('/admin,/admin/*,/worlds,/worlds/*')
  );
  assert.deepEqual(resolveActiveMounts(bases, registry, false), ['infra']);
  assert.deepEqual(resolveActiveMounts(bases, registry, true), [
    'infra',
    'worlds',
  ]);
});

test('fails closed on an unregistered mount or an empty list', () => {
  assert.throws(
    () => resolveActiveMounts(['/admin', '/unknown'], registry),
    /\/unknown/u
  );
  assert.throws(
    () => resolveActiveMounts(['/roadmap'], registry),
    /No committed/u
  );
  assert.throws(() => resolveActiveMounts([], registry), /No committed/u);
});

test('independent Web builds do not advertise a pending Wave 4 mount', () => {
  const candidate = config(
    '/admin,/admin/*,/drive,/drive/*,/chat,/chat/*,/cms,/cms/*,/forms,/forms/*,/git,/git/*,/ai,/ai/*,/storefront,/storefront/*,/external,/external/*,/playground,/playground/*'
  );
  assert.deepEqual(
    resolveActiveMounts(
      committedMountBases(candidate),
      registry,
      false,
      pendingWebMounts(() => 'pending')
    ),
    ['infra']
  );
  assert.deepEqual(
    resolveActiveMounts(
      committedMountBases(candidate),
      registry,
      true,
      pendingWebMounts(() => 'pending')
    ),
    ['infra']
  );
});

test('mount binding validation requires the selected pair and its exact service', () => {
  const candidate = {
    ...config('/drive,/drive/*,/chat,/chat/*'),
    services: [{ binding: 'MOUNT_DRIVE', service: 'tuturuuu-drive' }],
  };
  const flags = {
    type: 'plain_text',
    name: 'GATEWAY_MOUNTED_PATHS',
    text: '/drive,/drive/*',
  };
  const service = {
    type: 'service',
    name: 'MOUNT_DRIVE',
    service: 'tuturuuu-drive',
  };
  const version = (...bindings) => ({ result: { resources: { bindings } } });
  assert.doesNotThrow(() =>
    verifyMountBindings(candidate, version(flags, service), '/drive')
  );
  for (const incomplete of [
    version({ ...flags, text: '/drive' }, service),
    version(flags),
    version(flags, { ...service, service: 'another-worker' }),
    version(flags, { ...service, entrypoint: 'DifferentEntrypoint' }),
    version(flags, service, service),
  ]) {
    assert.throws(
      () => verifyMountBindings(candidate, incomplete, '/drive'),
      /not live/u
    );
  }
});

test('reports committed paths that are not live', () => {
  const live = {
    result: {
      bindings: [
        { name: 'GATEWAY_MOUNTED_PATHS', text: '/admin,/admin/*,/mail' },
      ],
    },
  };
  assert.deepEqual(
    missingLivePaths(config('/admin,/admin/*,/mail,/mail/*'), live),
    ['/mail/*']
  );
});

test('the committed inventory resolves, and the CLI checks it against live', () => {
  const out = execFileSync('node', [SCRIPT], { encoding: 'utf8' }).trim();
  assert.match(out, /^[a-z-]+(,[a-z-]+)*$/u);
  assert.ok(out.split(',').includes('infra'));

  const dir = mkdtempSync(join(tmpdir(), 'active-mounts-'));
  const stale = join(dir, 'version.json');
  writeFileSync(
    stale,
    JSON.stringify({ bindings: [{ name: 'GATEWAY_MOUNTED_PATHS', text: '' }] })
  );
  assert.throws(
    () => execFileSync('node', [SCRIPT, '--live', stale], { stdio: 'pipe' }),
    /not live/u
  );
});

test('keeps gateway and legacy redirect routing at the baseline while off', () => {
  const gateway = readCommittedConfig(false);
  const redirect = readRedirectConfig(false);
  assert.equal(
    gateway.vars.GATEWAY_MOUNTED_PATHS,
    '/learn,/nova,/nova/*,/roadmap,/tools,/tools/*,/teach,/teach/*,/lms,/lms/*,/admin,/admin/*,/meet,/meet/*,/mail,/mail/*,/contacts,/contacts/*,/calendar,/calendar/*,/apps,/apps/*,/finance,/finance/*,/tasks,/tasks/*,/drive,/drive/*,/chat,/chat/*,/cms,/cms/*,/forms,/forms/*,/git,/git/*,/ai,/ai/*,/docs,/docs/*,/sheets,/sheets/*,/slides,/slides/*,/wiki,/wiki/*,/external,/external/*,/track,/track/*,/whiteboards,/whiteboards/*,/storefront,/storefront/*'
  );
  assert.deepEqual(
    redirect.vars.SUBDOMAIN_REDIRECT_APPS.split(',').slice(0, 7),
    ['apps', 'mail', 'calendar', 'meet', 'tasks', 'finance', 'tools']
  );
  assert.deepEqual(
    resolveActiveMounts(
      committedMountBases(gateway),
      registry,
      false,
      pendingWebMounts(() => 'pending')
    ),
    [
      'calendar',
      'contacts',
      'docs-app',
      'finance',
      'infra',
      'learn',
      'mail',
      'meet',
      'nova',
      'tasks',
      'teach',
      'sheets',
      'slides',
    ]
  );
});

test('every candidate legacy redirect has a binding to its mounted Worker', () => {
  const gateway = readCommittedConfig(true);
  const redirect = readRedirectConfig(true);
  const bases = new Set(committedMountBases(gateway));
  const aliasApps = new Map([
    ['admin', 'infra'],
    ['infrastructure', 'infra'],
    ['store', 'storefront'],
    ['stores', 'storefront'],
    ['storefronts', 'storefront'],
  ]);
  for (const host of redirect.vars.SUBDOMAIN_REDIRECT_APPS.split(',')) {
    if (RENAMED_APPS.has(host)) {
      assert.equal(registry.getAppBasePath(host), null, `${host} is mounted`);
      continue;
    }
    const base = registry.getAppBasePath(aliasApps.get(host) ?? host);
    assert.ok(bases.has(base), `Missing gateway mount for ${host}`);
    const upstream = gateway.services.find(
      (entry) => entry.binding === `MOUNT_${base.slice(1).toUpperCase()}`
    );
    const legacy = redirect.services.find(
      (entry) => entry.binding === `APP_${host.toUpperCase()}`
    );
    assert.ok(upstream && legacy, `Missing service binding for ${host}`);
    assert.equal(legacy.service, upstream.service);
  }
});

test('renders an unattached Tasks-only redirect Worker with an explicit status', () => {
  const temporary = JSON.parse(
    execFileSync('node', [SCRIPT, '--render-tasks-redirect'], {
      encoding: 'utf8',
    })
  );
  const permanent = JSON.parse(
    execFileSync('node', [SCRIPT, '--render-tasks-redirect', '--permanent'], {
      encoding: 'utf8',
    })
  );

  assert.deepEqual(temporary, readTasksRedirectConfig());
  assert.equal(temporary.name, 'tuturuuu-tasks-legacy-redirect');
  assert.equal(temporary.main, 'src/subdomain-redirect-worker.ts');
  assert.equal(temporary.workers_dev, false);
  assert.equal(temporary.preview_urls, false);
  assert.equal(Object.hasOwn(temporary, 'routes'), false);
  assert.equal(Object.hasOwn(temporary, 'route'), false);
  assert.deepEqual(temporary.vars, {
    SHARED_HOST: 'tuturuuu.com',
    SUBDOMAIN_REDIRECT_APPS: 'tasks',
    TASKS_LEGACY_REDIRECT_STATUS: '307',
  });
  assert.deepEqual(temporary.services, [
    { binding: 'APP_TASKS', service: 'tuturuuu-tasks' },
  ]);
  assert.deepEqual(permanent, {
    ...temporary,
    vars: { ...temporary.vars, TASKS_LEGACY_REDIRECT_STATUS: '301' },
  });
});

test('renamed apps keep their legacy host binding but no mount', () => {
  assert.deepEqual([...RENAMED_APPS], ['rewise']);
  const gateway = readCommittedConfig(true);
  const redirect = readRedirectConfig(true);
  for (const app of RENAMED_APPS) {
    assert.ok(
      redirect.vars.SUBDOMAIN_REDIRECT_APPS.split(',').includes(app),
      `${app} is not a candidate legacy redirect`
    );
    assert.ok(
      redirect.services.some(
        (entry) => entry.binding === `APP_${app.toUpperCase()}`
      ),
      `${app} lost its legacy binding`
    );
    assert.ok(
      !gateway.services.some(
        (entry) => entry.binding === `MOUNT_${app.toUpperCase()}`
      ),
      `${app} is still mounted on the gateway`
    );
  }
});

test('activation records can independently change one Web mount', () => {
  const bases = ['/admin', '/drive', '/chat'];
  const mounts = (active) =>
    resolveActiveMounts(
      bases,
      registry,
      false,
      pendingWebMounts((app) => (active.includes(app) ? 'active' : 'pending'))
    );
  assert.deepEqual(mounts([]), ['infra']);
  assert.deepEqual(new Set(mounts(['drive'])), new Set(['infra', 'drive']));
  assert.deepEqual(new Set(mounts(['chat'])), new Set(['infra', 'chat']));
  assert.deepEqual(
    new Set(mounts(['chat', 'drive'])),
    new Set(['infra', 'chat', 'drive'])
  );
  assert.throws(
    () => pendingWebMounts(() => 'typo'),
    /invalid web activation/i
  );
});
