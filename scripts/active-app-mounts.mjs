#!/usr/bin/env node
// Prints Web's active-mount list (NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS):
// the app names of the mounts committed in apps/gateway/wrangler.jsonc,
// resolved through the shared-origin registry (packages/utils app-mounts.ts),
// aliases and the committed Apex activation included. Node only, no dependencies, so a fresh checkout can run
// it before `bun install`.
//
// Fails closed: a committed mount that resolves to no registered app and is
// not a known session-less mount exits non-zero, as does an empty list.
//
//   node scripts/active-app-mounts.mjs
//   node scripts/active-app-mounts.mjs --live <version.json>
//   node scripts/active-app-mounts.mjs --verify-mount /<app> --receipt <signed.json>
//   node scripts/active-app-mounts.mjs --render-redirect
//   node scripts/active-app-mounts.mjs --render-tasks-redirect [--permanent]
//
// `--live` takes a captured gateway version (the Workers versions API result,
// or its `result`) and exits non-zero unless every committed mount path is
// present in the capture. --verify-mount checks current serving deployments
// and a signed-in acceptance receipt using the protected read credential.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APEX_MIGRATION } from './apex-migration.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CONFIG = `${ROOT}apps/gateway/wrangler.jsonc`;
export const gatewayConfigPath = CONFIG.slice(ROOT.length);
export const REDIRECT_CONFIG = CONFIG.replace(
  /\.jsonc$/u,
  '.subdomain-redirect.jsonc'
);
const WAVE_THREE_REDIRECT_APPS = ['learn', 'teach', 'nova', 'admin'];
// Apps whose legacy host joins the redirect through a declaration in
// apps/gateway/redirect-apps/<app>.json: `service` names the bound Worker and
// optional `status` ('307' canary, '301' after signed-in QA) renders
// `<APP>_LEGACY_REDIRECT_STATUS`.
const DECLARED_REDIRECT_APPS = [
  ...WAVE_THREE_REDIRECT_APPS,
  'chat',
  'cms',
  'inventory',
  'pay',
];
const LEGACY_REDIRECT_STATUSES = new Set(['301', '307']);
const REGISTRY = `${ROOT}packages/utils/src/app-mounts.ts`;

// This CLI also runs from CommonJS-oriented checkouts. Read the one literal
// switch without loading the TypeScript module into the CLI's stderr stream.
const activation =
  /^export const APEX_MIGRATION_ACTIVE = (true|false);$/mu.exec(
    readFileSync(REGISTRY, 'utf8')
  );
if (!activation) throw new Error('Invalid Apex migration activation switch');
export const apexMigrationActive = activation[1] === 'true';

/**
 * Mounted Workers that have no `/<base>/verify-token` route (no signed-in
 * app, or none yet): Web never returns a login to them, so they are never
 * listed. Apps is a public catalogue; Tools moves out of this set once it
 * serves /tools/verify-token.
 */
export const SESSIONLESS_MOUNTS = new Set([
  '/roadmap',
  '/lms',
  '/tools',
  '/apps',
  '/external',
  '/playground',
]);

/**
 * Mounts the gateway routes before Web links to them. Web's switcher and
 * logins keep the app's subdomain until the mount passes signed-in
 * acceptance; the app's next change removes it here so Web lists it. A web
 * family can publish before the gateway in a production round, so listing a
 * mount in the same change as its gateway write could send Web links to a
 * path that is not live yet.
 */
export const WEB_ACTIVATION_APPS = Object.freeze([
  'ai',
  'chat',
  'cms',
  'drive',
  'forms',
  'git',
  'inventory',
  'storefront',
  'track',
  'whiteboards',
  'wiki',
]);

export function pendingWebMounts(
  read = (app) =>
    readFileSync(`${ROOT}scripts/web-mount-activations/${app}.txt`, 'utf8')
) {
  return new Set(
    WEB_ACTIVATION_APPS.flatMap((app) => {
      const state = read(app).trim();
      if (state === 'pending') return [`/${app}`];
      if (state === 'active') return [];
      throw new Error(`Invalid Web activation state for ${app}`);
    })
  );
}

/** Parses JSONC: line and block comments and trailing commas. */
export function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      out += char;
      if (char === '\\') out += text[++i] ?? '';
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/gu, '$1'));
}

/** The committed mount bases, e.g. `/admin` for `/admin,/admin/*`. */
export function committedMountBases(config) {
  const paths = String(config.vars?.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return [...new Set(paths.map((path) => path.replace(/\/\*$/u, '')))];
}

/** App names for `bases`, in registry order; throws on an unresolved base. */
export function resolveActiveMounts(
  bases,
  registry,
  active = apexMigrationActive,
  pending = pendingWebMounts()
) {
  const byBase = new Map();
  for (const app of Object.keys(registry.ONE_ORIGIN_APP_BASE_PATHS))
    for (const base of registry.getAppMountBasePaths(app))
      byBase.set(base, app);
  const apps = new Set();
  const unresolved = [];
  for (const base of bases) {
    if (
      SESSIONLESS_MOUNTS.has(base) ||
      pending.has(base) ||
      (!active && base === '/worlds')
    )
      continue;
    const app = byBase.get(base);
    if (app) apps.add(app);
    else unresolved.push(base);
  }
  if (unresolved.length)
    throw new Error(
      `Committed gateway mounts resolve to no registered app: ${unresolved.join(', ')}`
    );
  if (!apps.size) throw new Error('No committed mount resolves to an app');
  return Object.keys(registry.ONE_ORIGIN_APP_BASE_PATHS).filter((app) =>
    apps.has(app)
  );
}

function versionBindings(version) {
  const result = version.result ?? version;
  return result.resources?.bindings ?? result.bindings ?? [];
}

/** Committed mount paths missing from a captured live gateway version. */
export function missingLivePaths(config, version) {
  const bindings = versionBindings(version);
  const live = new Set(
    String(
      bindings.find((binding) => binding.name === 'GATEWAY_MOUNTED_PATHS')
        ?.text ?? ''
    )
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
  return String(config.vars?.GATEWAY_MOUNTED_PATHS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((path) => path && !live.has(path));
}

/** Confirm a version carries the exact two paths and service target. */
export function verifyMountBindings(config, version, base) {
  if (!/^\/[a-z][a-z0-9-]*$/u.test(base)) {
    throw new Error('Expected one mount base such as /drive');
  }
  const paths = [base, `${base}/*`];
  const bindingName = `MOUNT_${base.slice(1).toUpperCase().replaceAll('-', '_')}`;
  const expected = config.services?.find(
    ({ binding }) => binding === bindingName
  );
  const committed = config.vars?.GATEWAY_MOUNTED_PATHS?.split(',') ?? [];
  if (!expected || !paths.every((path) => committed.includes(path))) {
    throw new Error(`${base}: missing committed mount pair or service`);
  }
  const bindings = versionBindings(version).filter(({ name }) =>
    [bindingName, 'GATEWAY_MOUNTED_PATHS'].includes(name)
  );
  const [actual] = bindings.filter(({ name }) => name === bindingName);
  const flags = bindings.find(({ name }) => name === 'GATEWAY_MOUNTED_PATHS');
  if (
    bindings.length !== 2 ||
    flags?.type !== 'plain_text' ||
    missingLivePaths(
      { vars: { GATEWAY_MOUNTED_PATHS: paths.join(',') } },
      version
    ).length > 0 ||
    actual?.type !== 'service' ||
    actual.service !== expected.service ||
    (actual.environment ?? 'production') !==
      (expected.environment ?? 'production') ||
    actual.entrypoint !== expected.entrypoint
  ) {
    throw new Error(
      `${base}: exact mount path pair and ${bindingName} are not live on the gateway`
    );
  }
}

function addRouting(config, { flag, entries, prefix, values }) {
  const settings = new Set(config.vars[flag].split(',').filter(Boolean));
  const services = new Map(
    config.services.map((entry) => [entry.binding, entry])
  );
  for (const [app, service] of Object.entries(entries)) {
    for (const value of values(app)) settings.add(value);
    const binding = `${prefix}_${app.toUpperCase()}`;
    services.set(binding, { binding, service });
  }
  return {
    ...config,
    vars: { ...config.vars, [flag]: [...settings].join(',') },
    services: [...services.values()],
  };
}

/** Add the coordinated mount batch to a deployment only when activated. */
export function withApexGatewayConfig(config, active = apexMigrationActive) {
  return active
    ? addRouting(config, {
        flag: 'GATEWAY_MOUNTED_PATHS',
        entries: APEX_MIGRATION.mounts,
        prefix: 'MOUNT',
        values: (app) => [`/${app}`, `/${app}/*`],
      })
    : config;
}

/** Committed gateway routing after applying the shared activation switch. */
export function readCommittedConfig(active = apexMigrationActive) {
  return withApexGatewayConfig(
    parseJsonc(readFileSync(CONFIG, 'utf8')),
    active
  );
}

/** Legacy Worker config after applying the same activation switch. */
export function readRedirectConfig(active = apexMigrationActive) {
  const config = parseJsonc(readFileSync(REDIRECT_CONFIG, 'utf8'));
  // The committed allowlist is the serving one; declarations only add to it.
  const apps = String(config.vars?.SUBDOMAIN_REDIRECT_APPS ?? '')
    .split(',')
    .map((app) => app.trim())
    .filter(Boolean);
  const committedApps = new Set(apps);
  const declared = [];
  for (const app of DECLARED_REDIRECT_APPS) {
    const path = `${ROOT}apps/gateway/redirect-apps/${app}.json`;
    let declaration;
    try {
      declaration = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    const binding = legacyBindingName(app);
    if (typeof declaration?.service !== 'string' || !declaration.service.trim())
      throw new Error(`Missing ${binding} legacy redirect binding in ${path}`);
    const { status, ...service } = declaration;
    if (status !== undefined) {
      if (!LEGACY_REDIRECT_STATUSES.has(status))
        throw new Error(`Invalid legacy redirect status in ${path}`);
      const key = `${legacyKey(app)}_LEGACY_REDIRECT_STATUS`;
      // A serving app keeps its effective status: its committed variable, or
      // the Worker default (307 for Tasks, 301 otherwise).
      const effective =
        config.vars[key] ??
        (committedApps.has(app)
          ? app === 'tasks'
            ? '307'
            : '301'
          : undefined);
      if (effective !== undefined && effective !== status)
        throw new Error(`Conflicting ${key} in ${path}`);
      if (config.vars[key] === undefined && !committedApps.has(app))
        config.vars[key] = status;
    }
    if (!apps.includes(app)) apps.push(app);
    declared.push(app);
    // A declared app that is already serving keeps its committed binding; a
    // declaration naming another Worker for it is refused, never merged.
    const committed = config.services.filter(
      (entry) => entry.binding === binding
    );
    if (committed.length === 0) config.services.push({ ...service, binding });
    else if (
      committed.length !== 1 ||
      Object.keys(service).length !== 1 ||
      Object.keys(committed[0]).length !== 2 ||
      committed[0].service !== service.service
    )
      throw new Error(
        `Conflicting ${binding} legacy redirect binding in ${path}`
      );
  }
  config.vars.SUBDOMAIN_REDIRECT_APPS = apps.join(',');
  const rendered = active
    ? addRouting(config, {
        flag: 'SUBDOMAIN_REDIRECT_APPS',
        entries: Object.fromEntries(
          Object.entries(APEX_MIGRATION.legacyHosts).filter(
            ([app]) =>
              !WAVE_THREE_REDIRECT_APPS.includes(app) && !declared.includes(app)
          )
        ),
        prefix: 'APP',
        values: (app) => [app],
      })
    : config;
  for (const app of rendered.vars.SUBDOMAIN_REDIRECT_APPS.split(',')) {
    const binding = legacyBindingName(app);
    const matches = rendered.services.filter(
      (entry) => entry.binding === binding
    );
    if (matches.length !== 1 || !matches[0]?.service?.trim())
      throw new Error(
        `Missing or ambiguous ${binding} legacy redirect binding`
      );
  }
  return rendered;
}

function legacyKey(app) {
  return app.replace(/-/gu, '_').toUpperCase();
}

function legacyBindingName(app) {
  return `APP_${legacyKey(app)}`;
}

/** Render the Tasks redirect Worker without attaching any hostname. */
export function readTasksRedirectConfig(permanent = false) {
  const config = readRedirectConfig(false);
  const tasks = config.services.find((entry) => entry.binding === 'APP_TASKS');
  if (!tasks) throw new Error('Missing APP_TASKS legacy redirect binding');

  return {
    name: 'tuturuuu-tasks-legacy-redirect',
    main: config.main,
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    workers_dev: false,
    preview_urls: false,
    limits: config.limits,
    observability: config.observability,
    vars: {
      SHARED_HOST: config.vars.SHARED_HOST,
      SUBDOMAIN_REDIRECT_APPS: 'tasks',
      TASKS_LEGACY_REDIRECT_STATUS: permanent ? '301' : '307',
    },
    services: [tasks],
  };
}

async function main(argv) {
  if (argv.includes('--render-tasks-redirect')) {
    const tasks = readTasksRedirectConfig(argv.includes('--permanent'));
    process.stdout.write(`${JSON.stringify(tasks, null, 2)}\n`);
    return;
  }
  if (argv.includes('--render-redirect')) {
    process.stdout.write(`${JSON.stringify(readRedirectConfig(), null, 2)}\n`);
    return;
  }
  const config = readCommittedConfig();
  const liveIndex = argv.indexOf('--live');
  const mountIndex = argv.indexOf('--verify-mount');
  if (mountIndex !== -1) {
    const receiptIndex = argv.indexOf('--receipt');
    const app = argv[mountIndex + 1]?.slice(1);
    if (
      liveIndex !== -1 ||
      receiptIndex === -1 ||
      !argv[receiptIndex + 1] ||
      argv[mountIndex + 1] !== `/${app}` ||
      !WEB_ACTIVATION_APPS.includes(app)
    ) {
      throw new Error(
        '--verify-mount needs /<app> and --receipt <signed.json>'
      );
    }
    const shaIndex = argv.indexOf('--source-sha');
    const sourceSha = argv[shaIndex + 1];
    if (shaIndex === -1 || !/^[a-f0-9]{40}$/u.test(sourceSha ?? '')) {
      throw new Error('--verify-mount needs --source-sha <published sha>');
    }
    const { verifyWebMountActivation, cloudflareMountRead } =
      await import('./ci/web-mount-serving.mjs');
    const { githubAncestry } = await import('./ci/web-mount-publication.mjs');
    await verifyWebMountActivation({
      app,
      config,
      receipt: JSON.parse(readFileSync(argv[receiptIndex + 1], 'utf8')),
      publicKey: process.env.VINEXT_MOUNT_ACCEPTANCE_PUBLIC_KEY,
      read: cloudflareMountRead(process.env.VINEXT_MOUNT_READ_TOKEN),
      sourceSha,
      isAncestor: githubAncestry(),
    });
    return;
  }
  if (liveIndex !== -1) {
    const file = argv[liveIndex + 1];
    if (!file) throw new Error('--live needs a captured version file');
    const version = JSON.parse(readFileSync(file, 'utf8'));
    const missing = missingLivePaths(config, version);
    if (missing.length)
      throw new Error(
        `Committed mounts are not live on the gateway: ${missing.join(', ')}`
      );
  }
  const registry = await import(REGISTRY);
  process.stdout.write(
    `${resolveActiveMounts(committedMountBases(config), registry).join(',')}\n`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
