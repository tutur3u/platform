import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apexMigrationActive,
  withApexGatewayConfig,
} from '../active-app-mounts.mjs';

// Deploy config for the tuturuuu.com gateway (apps/gateway) built from the
// committed wrangler.jsonc and the serving Worker's version, so a CI deploy keeps
// what operators set on the live Worker:
// - plain-text vars: live values win over committed defaults, except mount
//   paths are merged and the family flag is set by the deploy. Both origin
//   overrides must match live. Routing switches (RESEARCH_ROUTING_ENABLED,
//   GATEWAY_MARKETING_GROUPS) take only the committed value, so a live value
//   cannot turn a mount on or keep a page group on the marketing origin.
// - service bindings: keep live and committed bindings and add flagged web
//   families;
// - secrets: not written here; a version upload inherits them. Every name in
//   the committed `secrets.required` must already be a live secret.
// Native rate-limit bindings come from the committed config and may be
// carried forward only if the same policy is serving.
// Any other live binding type stops the deploy instead of being dropped.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ORIGIN_NAMES = ['WEB_ORIGIN', 'MARKETING_ORIGIN'];
const MOUNT_PATHS = 'GATEWAY_MOUNTED_PATHS';
const MOUNT_PATH_PATTERN = /^\/([a-z][a-z0-9-]*)(?:\/\*)?$/u;
const FORBIDDEN_NAMES = ['GATEWAY_ACCEPTANCE_HOST', 'VERCEL_PROTECTION_BYPASS'];
export const COMMITTED_SWITCHES = [
  'RESEARCH_ROUTING_ENABLED',
  'GATEWAY_MARKETING_GROUPS',
];
const KEPT_TYPES = new Set([
  'plain_text',
  'secret_text',
  'service',
  'ratelimit',
]);
const VERSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

export const gatewayRateLimits = [
  JSON.parse(
    readFileSync(
      resolve(ROOT, 'apps/gateway/src/public-wiki-rate-config.json'),
      'utf8'
    )
  ),
];

export function stripJsonComments(text) {
  return text
    .replace(
      /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu,
      (match, string) => string ?? ''
    )
    .replace(/,(\s*[}\]])/gu, '$1');
}

export function readJsonc(path) {
  return JSON.parse(stripJsonComments(readFileSync(path, 'utf8')));
}

export const START_FAMILY = 'start';
const START_PHASES_FILE = resolve(
  ROOT,
  'apps/web/cloudflare/start-phases.json'
);

/** The committed Start phase table (apps/web/cloudflare/start-phases.json). */
export function readStartPhases(path = START_PHASES_FILE) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * The TanStack Start Worker as a gateway family. It owns no paths of its own
 * (its routes are the phase-claimed entries of the generated table), holds no
 * secret, and is activated only by a reviewed `activated: true` commit in the
 * phase table.
 */
export function startFamily(start) {
  if (start.worker !== 'tuturuuu-web-start') {
    throw new Error('Start phases must name the tuturuuu-web-start Worker');
  }
  return {
    id: START_FAMILY,
    worker: start.worker,
    kind: 'pages',
    enabled: true,
    activated: start.activated === true,
    held: null,
    localized: true,
    assetPrefix: `/_f/${START_FAMILY}`,
    exact: [],
    prefix: [],
    exclude: [],
  };
}

export function familyBinding(id) {
  return `WEB_FAMILY_${id.toUpperCase().replaceAll('-', '_')}`;
}

/**
 * Families GATEWAY_WEB_FAMILIES may name: the OpenNext families, the vinext
 * families (apps/web/cloudflare/vinext/families.json) and the Start family
 * (apps/web/cloudflare/start-phases.json), whose phases are returned as
 * `startPhases`. A vinext family replaces a disabled OpenNext family with the
 * same id; both enabled is an error, because they would share the
 * WEB_FAMILY_<ID> binding. `start` is reserved for the Start Worker.
 */
export function gatewayFamilies(openNext, vinext, start = readStartPhases()) {
  const vinextFamilies = vinext?.families ?? [];
  const ids = new Set(vinextFamilies.map((family) => family.id));
  if (ids.size !== vinextFamilies.length) {
    throw new Error('vinext family ids are not unique');
  }
  if (
    ids.has(START_FAMILY) ||
    openNext.families.some((family) => family.id === START_FAMILY)
  ) {
    throw new Error(`${START_FAMILY} is reserved for the Start Worker`);
  }
  for (const family of openNext.families) {
    if (ids.has(family.id) && family.enabled) {
      throw new Error(
        `OpenNext family ${family.id} is enabled and also a vinext family`
      );
    }
  }
  return {
    ...openNext,
    families: [
      ...openNext.families.filter((family) => !ids.has(family.id)),
      ...vinextFamilies,
      ...(start ? [startFamily(start)] : []),
    ],
    startPhases: start?.phases ?? [],
  };
}

export function parseFlagged(value) {
  return [
    ...new Set(
      (value ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    ),
  ];
}

function httpsOrigin(name, value) {
  let url;
  try {
    url = new URL(value ?? '');
  } catch {
    throw new Error(`${name} must be an https origin`);
  }
  if (
    url.protocol !== 'https:' ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(`${name} must be an https origin`);
  }
  return url.origin;
}

function configContainsName(value, name) {
  if (value === name) return true;
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(
    ([key, entry]) => key === name || configContainsName(entry, name)
  );
}

function checkForbiddenNames(base, liveBindings, env) {
  const forbidden = FORBIDDEN_NAMES.filter(
    (name) =>
      Object.hasOwn(env, name) ||
      liveBindings.some((binding) => binding.name === name) ||
      configContainsName(base, name)
  );
  if (forbidden.length > 0) {
    throw new Error(forbidden.map((name) => `${name} is set`).join('\n'));
  }
}

/**
 * @param {object} base committed apps/gateway/wrangler.jsonc
 * @param {Array<{type: string, name: string, text?: string, service?: string, environment?: string, entrypoint?: string}>} liveBindings
 * @param {{families: Array<{id: string, enabled: boolean, worker: string}>}} families
 * @param {Record<string, string | undefined>} env
 */
export function deployConfig(
  base,
  liveBindings,
  families,
  env,
  apexActive = false
) {
  base = withApexGatewayConfig(base, apexActive);
  if (base.name === 'tuturuuu-gateway' && base.ratelimits === undefined)
    base = { ...base, ratelimits: gatewayRateLimits };
  checkForbiddenNames(base, liveBindings, env);
  const vars = { ...base.vars };
  const services = new Map(
    (base.services ?? []).map((service) => [service.binding, service])
  );
  const rateLimits = new Map(
    (base.ratelimits ?? []).map((limit) => [limit.name, limit])
  );
  const committedMounts = parseFlagged(base.vars?.[MOUNT_PATHS]);
  for (const path of committedMounts) {
    const segment = MOUNT_PATH_PATTERN.exec(path)?.[1];
    if (!segment || segment === 'api') {
      throw new Error(`Invalid committed gateway mount path: ${path}`);
    }
    const binding = `MOUNT_${segment.toUpperCase().replaceAll('-', '_')}`;
    if (!services.get(binding)?.service) {
      throw new Error(`Committed gateway mount ${path} requires ${binding}`);
    }
  }
  for (const binding of liveBindings) {
    if (!KEPT_TYPES.has(binding.type)) {
      throw new Error(
        `Live gateway binding ${binding.name} has type ${binding.type}; add it to the deploy config before deploying from CI.`
      );
    }
    const rateLimit = rateLimits.get(binding.name);
    if (rateLimit || binding.type === 'ratelimit') {
      if (
        binding.type !== 'ratelimit' ||
        !rateLimit ||
        rateLimit.namespace_id !== binding.namespace_id ||
        rateLimit.simple.limit !== binding.simple?.limit ||
        rateLimit.simple.period !== binding.simple?.period
      ) {
        throw new Error(
          `Committed gateway rate limit ${binding.name} differs from live`
        );
      }
      continue;
    }
    const { name, service, entrypoint } = binding;
    // Version readback names the default environment "production"; a binding
    // without an environment targets the same one.
    const environment =
      binding.environment === 'production' ? undefined : binding.environment;
    const committed = services.get(name);
    if (
      committed &&
      (binding.type !== 'service' ||
        committed.service !== service ||
        committed.environment !== environment ||
        committed.entrypoint !== entrypoint)
    ) {
      throw new Error(`Committed gateway service ${name} differs from live`);
    }
    if (binding.type === 'plain_text') vars[name] = binding.text ?? '';
    if (binding.type === 'service') {
      services.set(name, {
        binding: name,
        service,
        ...(environment === undefined ? {} : { environment }),
        ...(entrypoint === undefined ? {} : { entrypoint }),
      });
    }
  }
  for (const name of COMMITTED_SWITCHES) {
    if (Object.hasOwn(base.vars ?? {}, name)) vars[name] = base.vars[name];
    else delete vars[name];
  }
  const secrets = new Set(
    liveBindings.filter((b) => b.type === 'secret_text').map((b) => b.name)
  );
  for (const name of [
    ...ORIGIN_NAMES,
    'GATEWAY_WEB_FAMILIES',
    'GATEWAY_WEB_START_PHASES',
    MOUNT_PATHS,
    ...COMMITTED_SWITCHES,
  ]) {
    if (secrets.has(name)) {
      throw new Error(
        `${name} is a live gateway secret; delete it before deploying it as a variable.`
      );
    }
  }
  for (const name of requiredSecrets(base)) {
    if (!secrets.has(name)) {
      throw new Error(
        `Live gateway secret ${name} is missing; set it before deploying.`
      );
    }
  }
  vars[MOUNT_PATHS] = parseFlagged(
    [...committedMounts, vars[MOUNT_PATHS]].join(',')
  ).join(',');
  for (const name of ORIGIN_NAMES) {
    const origin = httpsOrigin(name, env[name]);
    const live = liveBindings.filter((binding) => binding.name === name);
    if (
      live.length !== 1 ||
      live[0].type !== 'plain_text' ||
      live[0].text !== origin
    ) {
      throw new Error(`${name} differs from live`);
    }
    vars[name] = origin;
  }
  const flagged = parseFlagged(env.GATEWAY_WEB_FAMILIES);
  // A CI deploy must never silently stop routing a family the live gateway
  // serves: its paths would fall to `web-rest`, which does not own them (503
  // without a web-rest binding). Dropping one is a reviewed change to the live
  // gateway first, not a variable edit.
  const liveFlagged = parseFlagged(
    liveBindings.find(
      (binding) =>
        binding.type === 'plain_text' && binding.name === 'GATEWAY_WEB_FAMILIES'
    )?.text
  );
  const dropped = liveFlagged.filter((id) => !flagged.includes(id));
  if (dropped.length > 0) {
    throw new Error(
      `GATEWAY_WEB_FAMILIES would stop routing live families: ${dropped.join(',')}`
    );
  }
  for (const id of flagged) {
    const family = families.families.find((candidate) => candidate.id === id);
    if (!family?.enabled) {
      throw new Error(
        'GATEWAY_WEB_FAMILIES contains an id that is not an enabled family'
      );
    }
    // Routing traffic to a family needs a reviewed commit that marks it
    // activated; the variable alone cannot switch a family on.
    if (family.activated !== true) {
      throw new Error(
        'GATEWAY_WEB_FAMILIES contains a family that is not activated'
      );
    }
    const binding = familyBinding(id);
    services.set(binding, { binding, service: family.worker });
  }
  vars.GATEWAY_WEB_FAMILIES = flagged.join(',');
  // The deploy environment is the source of truth for the Start phase list:
  // removing a phase is its rollback (its routes go back to their previous
  // family, which still serves), so a drop needs no guard. A listed phase
  // must be enabled in the committed phase table and needs `start` flagged.
  const phases = parseFlagged(env.GATEWAY_WEB_START_PHASES);
  const enabledPhases = new Set(
    (families.startPhases ?? [])
      .filter((phase) => phase.enabled === true)
      .map((phase) => phase.id)
  );
  for (const id of phases) {
    if (!/^[a-z][a-z0-9-]*$/u.test(id) || !enabledPhases.has(id)) {
      throw new Error(
        'GATEWAY_WEB_START_PHASES contains an id that is not an enabled Start phase'
      );
    }
  }
  if (phases.length > 0 && !flagged.includes(START_FAMILY)) {
    throw new Error(
      `GATEWAY_WEB_START_PHASES needs ${START_FAMILY} in GATEWAY_WEB_FAMILIES`
    );
  }
  if (phases.length > 0) vars.GATEWAY_WEB_START_PHASES = phases.join(',');
  else delete vars.GATEWAY_WEB_START_PHASES;
  const { routes: _routes, ...rest } = base;
  return {
    ...rest,
    vars,
    services: [...services.values()].sort((a, b) =>
      a.binding.localeCompare(b.binding)
    ),
  };
}

/**
 * The Worker a flagged family id names and the secret names it must hold: a
 * vinext family's `worker` with the `requiredSecrets` of the table and of its
 * own entry, or an OpenNext family's `tuturuuu-web-<id>` and its committed
 * Worker config.
 */
export function familySpec(
  id,
  openNext,
  vinext,
  root = ROOT,
  start = readStartPhases()
) {
  if (!/^[a-z0-9-]+$/u.test(id)) throw new Error('invalid family id');
  // The Start Worker holds no secret today. The commit that activates it, or
  // first gives it a secret, must list the secret names here.
  if (id === START_FAMILY)
    return { worker: startFamily(start).worker, required: [] };
  const vinextFamily = vinext?.families?.find((family) => family.id === id);
  if (vinextFamily) {
    return {
      worker: vinextFamily.worker,
      required: [
        ...(vinext.requiredSecrets ?? []),
        ...(vinextFamily.requiredSecrets ?? []),
      ],
    };
  }
  const family = openNext.families.find((candidate) => candidate.id === id);
  const config = resolve(
    root,
    `apps/web/cloudflare/opennext/wrangler.${id}.jsonc`
  );
  if (!family || !existsSync(config)) {
    throw new Error(`${id} has no committed family Worker config`);
  }
  return {
    worker: `tuturuuu-web-${id}`,
    required: requiredSecrets(readJsonc(config)),
  };
}

/** Secret names a family's committed Worker config requires. */
export function requiredSecrets(config) {
  return config.secrets?.required ?? [];
}

async function gatewayRequest(resource) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } =
    process.env;
  if (!/^[a-f0-9]{32}$/u.test(account ?? '') || !token) {
    throw new Error('Cloudflare gateway account or API token is missing');
  }
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/tuturuuu-gateway${resource}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (!response.ok) {
    throw new Error(
      `Gateway read ${resource} failed with HTTP ${response.status}`
    );
  }
  const envelope = await response.json();
  if (!envelope.success) throw new Error(`Gateway read ${resource} failed`);
  return envelope.result;
}

async function servingGateway(request) {
  const deployment = (await request('/deployments'))?.deployments?.[0];
  const versions = deployment?.versions ?? [];
  const serving = versions.filter(({ percentage }) => percentage === 100);
  if (
    !VERSION_ID.test(deployment?.id ?? '') ||
    serving.length !== 1 ||
    !VERSION_ID.test(serving[0].version_id) ||
    versions.some(({ percentage }) => percentage !== 100 && percentage !== 0)
  ) {
    throw new Error('Expected exactly one gateway version serving 100%');
  }
  return { deploymentId: deployment.id, versionId: serving[0].version_id };
}

export async function assertServingGateway(snapshot, request = gatewayRequest) {
  const serving = await servingGateway(request);
  if (
    serving.deploymentId !== snapshot?.deploymentId ||
    serving.versionId !== snapshot?.versionId
  ) {
    throw new Error('Gateway deployment advanced since the captured preimage');
  }
}

export async function captureGatewaySettings(request = gatewayRequest) {
  const serving = await servingGateway(request);
  const version = await request(`/versions/${serving.versionId}`);
  const bindings = version?.resources?.bindings;
  if (version?.id !== serving.versionId || !Array.isArray(bindings)) {
    throw new Error(
      'Serving gateway version response has no matching bindings'
    );
  }
  await assertServingGateway(serving, request);
  // The version message records the build commit (`gateway <sha> ...`);
  // gateway-no-downgrade.mjs reads it to refuse replacing a newer gateway.
  const message = version.annotations?.['workers/message'];
  return {
    success: true,
    result: {
      ...serving,
      message: typeof message === 'string' ? message : null,
      bindings,
    },
  };
}

// cf emits the API result as JSON on stdout. Never echo the raw response.
export function checkFamilySecrets({ worker, required }, run = spawnSync) {
  if (
    typeof worker !== 'string' ||
    !/^[a-z0-9-]+$/u.test(worker) ||
    !Array.isArray(required)
  )
    throw new Error('invalid family secret specification');
  const cwd = resolve(ROOT, 'apps/gateway');
  const result = run(
    resolve(cwd, 'node_modules/.bin/cf'),
    ['workers', 'secrets', 'list', '--worker', worker],
    {
      cwd,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  if (result.error || result.status !== 0)
    throw new Error(`${worker}: secret inventory failed`);
  let entries;
  try {
    entries = JSON.parse(result.stdout);
  } catch {
    throw new Error(`${worker}: invalid secret inventory`);
  }
  if (
    !Array.isArray(entries) ||
    entries.some((entry) => typeof entry?.name !== 'string' || !entry.name)
  )
    throw new Error(`${worker}: invalid secret inventory`);
  const names = new Set(entries.map((entry) => entry.name));
  if (!required.every((name) => names.has(name)))
    throw new Error(`${worker}: missing a required secret name`);
}

async function main([command, ...args]) {
  if (command === 'capture') {
    const snapshot = await captureGatewaySettings();
    writeFileSync(args[0], `${JSON.stringify(snapshot, null, 2)}\n`, {
      mode: 0o600,
    });
    return 0;
  }
  if (command === 'assert-current') {
    const snapshot = JSON.parse(readFileSync(args[0], 'utf8'));
    await assertServingGateway(snapshot.result);
    return 0;
  }
  if (command === 'family-spec' || command === 'check-family-secrets') {
    const read = (path) =>
      JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));
    const spec = familySpec(
      args[0] ?? '',
      read('apps/web/cloudflare/opennext/families.json'),
      read('apps/web/cloudflare/vinext/families.json')
    );
    if (command === 'check-family-secrets') {
      checkFamilySecrets(spec);
      console.log(`${spec.worker}: required secret names present`);
    } else {
      console.log(JSON.stringify(spec));
    }
    return 0;
  }
  if (command === 'required-secrets') {
    console.log(JSON.stringify(requiredSecrets(readJsonc(args[0]))));
    return 0;
  }
  if (command === 'write') {
    const [settingsPath, outPath] = args;
    let settings;
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    } catch {
      throw new Error('Cannot read live gateway settings JSON');
    }
    if (!settings.success || !Array.isArray(settings.result?.bindings)) {
      throw new Error('Live gateway settings response has no bindings');
    }
    const config = deployConfig(
      readJsonc(resolve(ROOT, 'apps/gateway/wrangler.jsonc')),
      settings.result.bindings,
      gatewayFamilies(
        JSON.parse(
          readFileSync(
            resolve(ROOT, 'apps/web/cloudflare/opennext/families.json'),
            'utf8'
          )
        ),
        JSON.parse(
          readFileSync(
            resolve(ROOT, 'apps/web/cloudflare/vinext/families.json'),
            'utf8'
          )
        )
      ),
      process.env,
      apexMigrationActive
    );
    console.log(`GATEWAY_WEB_FAMILIES=${config.vars.GATEWAY_WEB_FAMILIES}`);
    console.log(
      `GATEWAY_WEB_START_PHASES=${config.vars.GATEWAY_WEB_START_PHASES ?? ''}`
    );
    for (const name of FORBIDDEN_NAMES) console.log(`${name}=unset`);
    writeFileSync(outPath, `${JSON.stringify(config, null, 2)}\n`);
    return 0;
  }
  throw new Error(
    'usage: gateway-deploy-config.mjs capture <settings.json> | assert-current <settings.json> | write <settings.json> <out.json> | required-secrets <config.jsonc> | family-spec <id> | check-family-secrets <id>'
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
