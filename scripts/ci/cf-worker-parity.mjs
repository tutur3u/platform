#!/usr/bin/env node
// Deployment-identity parity between a former Wrangler configuration and the
// cf configuration (cloudflare.config.ts or its emitted Build Output).
//
// Both shapes normalize to the same record. Settings outside the mapped set
// are retained under `unmapped` so an unreviewed difference fails the
// comparison instead of disappearing.
//
// CLI: node scripts/ci/cf-worker-parity.mjs <app-dir> <baseline.json>
// compares the app's emitted .cloudflare/output/v1 tree with the baseline.

import assert from 'node:assert/strict';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularFileSync } from '../safe-fs.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Wrangler keys that only steer local bundling or tooling, never the
// uploaded Worker identity.
const WRANGLER_TOOLING_KEYS = new Set([
  '$schema',
  'main',
  'alias',
  'dev',
  'build',
  'rules',
  'no_bundle',
  'find_additional_modules',
  'base_dir',
  'preserve_file_names',
  'minify',
]);

const CF_TOOLING_KEYS = new Set(['entrypoint']);

function sorted(values) {
  return [...values].sort();
}

function sortedObject(entries) {
  return Object.fromEntries(
    [...entries].sort(([left], [right]) => left.localeCompare(right))
  );
}

const camel = (key) => key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** Recursively camel-case keys and sort them, so both shapes compare equal. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return sortedObject(
    Object.entries(value).map(([key, item]) => [camel(key), canonical(item)])
  );
}

/** Keys of `value` outside `known`, canonicalized; undefined when none. */
function extraKeys(value, known) {
  const extra = Object.entries(value ?? {}).filter(([key]) => !known.has(key));
  return extra.length ? canonical(Object.fromEntries(extra)) : undefined;
}

function addUnmapped(identity, key, value) {
  if (value === undefined) return;
  identity.unmapped[key] = [...(identity.unmapped[key] ?? []), value];
}

/** Parse JSON with comments and trailing commas (wrangler.jsonc). */
export function parseJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++)
        if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1;
      assert.ok(i > 0, 'unterminated block comment');
    } else out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function storageClasses(migrations = []) {
  const classes = new Map();
  for (const migration of migrations) {
    const unknown = Object.keys(migration).filter(
      (key) =>
        ![
          'tag',
          'new_sqlite_classes',
          'new_classes',
          'renamed_classes',
          'deleted_classes',
        ].includes(key)
    );
    assert.deepEqual(unknown, [], 'unsupported Durable Object migration');
    for (const name of migration.new_sqlite_classes ?? [])
      classes.set(name, 'sqlite');
    for (const name of migration.new_classes ?? [])
      classes.set(name, 'legacy-kv');
    for (const { from, to } of migration.renamed_classes ?? []) {
      assert.ok(classes.has(from), `missing source class ${from} in rename`);
      classes.set(to, classes.get(from));
      classes.delete(from);
    }
    for (const name of migration.deleted_classes ?? []) classes.delete(name);
  }
  return sortedObject(classes);
}

function emptyIdentity() {
  return {
    name: undefined,
    accountId: undefined,
    compatibilityDate: undefined,
    compatibilityFlags: [],
    workersDev: undefined,
    previewUrls: undefined,
    sourceMaps: undefined,
    observability: undefined,
    crons: [],
    routes: [],
    vars: {},
    secrets: [],
    durableObjects: {},
    durableObjectClasses: {},
    unmapped: {},
  };
}

function finish(identity) {
  assert.equal(
    typeof identity.previewUrls,
    'boolean',
    'pin preview URL behavior explicitly'
  );
  assert.equal(
    typeof identity.observability?.enabled,
    'boolean',
    'pin observability.enabled'
  );
  assert.equal(
    typeof identity.observability?.headSamplingRate,
    'number',
    'pin observability.headSamplingRate'
  );
  assert.equal(
    typeof identity.observability?.logs?.enabled,
    'boolean',
    'pin observability.logs.enabled'
  );
  assert.equal(
    typeof identity.observability?.logs?.headSamplingRate,
    'number',
    'pin observability.logs.headSamplingRate'
  );
  assert.equal(
    typeof identity.observability?.logs?.invocationLogs,
    'boolean',
    'pin observability.logs.invocationLogs'
  );
  identity.crons.sort();
  identity.secrets.sort();
  identity.routes.sort((left, right) =>
    left.pattern.localeCompare(right.pattern)
  );
  identity.vars = sortedObject(Object.entries(identity.vars));
  identity.durableObjects = sortedObject(
    Object.entries(identity.durableObjects)
  );
  identity.unmapped = sortedObject(Object.entries(identity.unmapped));
  // Service bindings appear only on identities that declare one.
  if (identity.services)
    identity.services = sortedObject(Object.entries(identity.services));
  return JSON.parse(JSON.stringify(identity));
}

function route(pattern, zone, customDomain, extra) {
  return { pattern, zone, customDomain: customDomain || undefined, extra };
}

/** Normalize a Wrangler configuration object (wrangler.jsonc contents). */
export function normalizeWranglerConfig(raw) {
  const identity = emptyIdentity();
  for (const [key, value] of Object.entries(raw)) {
    if (WRANGLER_TOOLING_KEYS.has(key)) continue;
    switch (key) {
      case 'name':
        identity.name = value;
        break;
      case 'account_id':
        identity.accountId = value;
        break;
      case 'compatibility_date':
        identity.compatibilityDate = value;
        break;
      case 'compatibility_flags':
        identity.compatibilityFlags = sorted(value);
        break;
      case 'workers_dev':
        identity.workersDev = value;
        break;
      case 'preview_urls':
        identity.previewUrls = value;
        break;
      case 'upload_source_maps':
        identity.sourceMaps = value || undefined;
        break;
      case 'observability':
        identity.observability = canonical(value);
        break;
      case 'triggers':
        identity.crons.push(...(value.crons ?? []));
        addUnmapped(identity, 'triggers', extraKeys(value, new Set(['crons'])));
        break;
      case 'routes':
        for (const item of value) {
          if (typeof item === 'string') {
            identity.routes.push(route(item));
            continue;
          }
          const known = new Set([
            'pattern',
            'custom_domain',
            'zone_name',
            'zone_id',
          ]);
          // Both zone forms at once cannot be expressed by one cf zone.
          const zone = item.zone_name ?? item.zone_id;
          const extra =
            item.zone_name && item.zone_id
              ? { ...extraKeys(item, known), zoneId: item.zone_id }
              : extraKeys(item, known);
          identity.routes.push(
            route(item.pattern, zone, item.custom_domain, extra)
          );
        }
        break;
      case 'vars':
        for (const [name, varValue] of Object.entries(value))
          identity.vars[name] = varValue;
        break;
      case 'secrets':
        identity.secrets.push(...(value.required ?? []));
        addUnmapped(
          identity,
          'secrets',
          extraKeys(value, new Set(['required']))
        );
        break;
      case 'durable_objects':
        addUnmapped(
          identity,
          'durable_objects',
          extraKeys(value, new Set(['bindings']))
        );
        for (const binding of value.bindings ?? [])
          identity.durableObjects[binding.name] = {
            className: binding.class_name,
            scriptName: binding.script_name,
            extra: extraKeys(
              binding,
              new Set(['name', 'class_name', 'script_name'])
            ),
          };
        break;
      case 'migrations':
        identity.durableObjectClasses = storageClasses(value);
        break;
      default:
        identity.unmapped[key] = [canonical(value)];
    }
  }
  return finish(identity);
}

function cfBinding(identity, workerName, name, binding) {
  switch (binding.type) {
    case 'text':
    case 'json':
      identity.vars[name] = binding.value;
      addUnmapped(
        identity,
        `env.${name}`,
        extraKeys(binding, new Set(['type', 'value']))
      );
      return;
    case 'secret':
      identity.secrets.push(name);
      addUnmapped(
        identity,
        `env.${name}`,
        extraKeys(binding, new Set(['type']))
      );
      return;
    case 'worker':
      identity.services ??= {};
      identity.services[name] = {
        service: binding.worker,
        entrypoint: binding.exportName,
        extra: extraKeys(binding, new Set(['type', 'worker', 'exportName'])),
      };
      return;
    case 'durable-object':
      identity.durableObjects[name] = {
        className: binding.exportName,
        scriptName:
          binding.worker && binding.worker !== workerName
            ? binding.worker
            : undefined,
        extra: extraKeys(binding, new Set(['type', 'exportName', 'worker'])),
      };
      return;
    default:
      addUnmapped(identity, `env.${name}`, canonical(binding));
  }
}

function cfExports(identity, value) {
  const live = new Map();
  const renamed = [];
  for (const [name, entry] of Object.entries(value)) {
    const state = entry.state ?? 'created';
    const known = new Set(['type', 'storage', 'state', 'renamedTo']);
    if (
      entry.type !== 'durable-object' ||
      !['created', 'deleted', 'renamed'].includes(state)
    ) {
      // Transfers, containers and non-DO exports need explicit review.
      addUnmapped(identity, `exports.${name}`, canonical(entry));
      continue;
    }
    addUnmapped(identity, `exports.${name}`, extraKeys(entry, known));
    if (state === 'created') live.set(name, entry.storage);
    if (state === 'renamed') renamed.push([name, entry.renamedTo]);
  }
  // A rename must land on a live class, as a Wrangler renamed_classes step does.
  for (const [from, to] of renamed)
    if (!live.has(to))
      addUnmapped(identity, `exports.${from}`, { renamedTo: to });
  identity.durableObjectClasses = sortedObject(live);
}

/**
 * Normalize a cf configuration: either the object exported by
 * cloudflare.config.ts, or `{ ...rootConfig, worker }` read from the Build
 * Output Specification (including its bundle `manifest`).
 */
export function normalizeCfConfig(config) {
  const identity = emptyIdentity();
  const { accountId, buildContext: _buildContext, worker, ...rest } = config;
  identity.accountId = accountId;
  for (const [key, value] of Object.entries(rest))
    identity.unmapped[key] = [canonical(value)];
  for (const [key, value] of Object.entries(worker)) {
    if (CF_TOOLING_KEYS.has(key)) continue;
    switch (key) {
      case 'name':
        identity.name = value;
        break;
      case 'compatibilityDate':
        identity.compatibilityDate = value;
        break;
      case 'compatibilityFlags':
        identity.compatibilityFlags = sorted(value);
        break;
      case 'workersDev':
        identity.workersDev = value;
        break;
      case 'previewUrls':
        identity.previewUrls = value;
        break;
      case 'manifest':
        // Uploaded source maps change the artifact; Wrangler only did so on opt-in.
        if (
          Object.values(value.modules ?? {}).some(
            (module) => module.type === 'sourcemap'
          )
        )
          identity.sourceMaps = true;
        break;
      case 'observability':
        identity.observability = canonical(value);
        break;
      case 'triggers':
        for (const trigger of value) {
          if (trigger.type === 'scheduled') {
            identity.crons.push(trigger.schedule);
            addUnmapped(
              identity,
              'triggers',
              extraKeys(trigger, new Set(['type', 'schedule']))
            );
          } else if (trigger.type === 'fetch')
            identity.routes.push(
              route(
                trigger.pattern,
                trigger.zone,
                undefined,
                extraKeys(trigger, new Set(['type', 'pattern', 'zone']))
              )
            );
          else
            addUnmapped(
              identity,
              `triggers.${trigger.type}`,
              canonical(trigger)
            );
        }
        break;
      case 'domains':
        for (const domain of value)
          identity.routes.push(
            typeof domain === 'string'
              ? route(domain, undefined, true)
              : route(
                  domain.hostname,
                  domain.zone,
                  true,
                  extraKeys(domain, new Set(['hostname', 'zone']))
                )
          );
        break;
      case 'env':
        for (const [name, binding] of Object.entries(value))
          cfBinding(identity, worker.name, name, binding);
        break;
      case 'exports':
        cfExports(identity, value);
        break;
      default:
        identity.unmapped[key] = [canonical(value)];
    }
  }
  return finish(identity);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function bundleFileParts(name) {
  assert.equal(typeof name, 'string', 'emitted module path');
  const parts = name.split('/');
  assert.ok(
    parts.every(
      (part) => part && part !== '.' && part !== '..' && !/[\\:\0]/u.test(part)
    ),
    'module escapes bundle'
  );
  return parts;
}

function requireBundleFile(workerDir, name) {
  const parts = bundleFileParts(name);
  let directory = join(workerDir, 'bundle');
  assert.ok(lstatSync(directory).isDirectory(), 'Build Output bundle');
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    assert.ok(lstatSync(directory).isDirectory(), 'entrypoint ancestor');
  }
  const entry = join(directory, parts.at(-1));
  const descriptor = openSync(
    entry,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    assert.ok(fstatSync(descriptor).isFile(), 'regular emitted module');
  } finally {
    closeSync(descriptor);
  }
}

function requireRegularOutputTree(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    assert.ok(
      !entry.isSymbolicLink(),
      'Build Output symlinks are not permitted'
    );
    if (entry.isDirectory()) {
      requireRegularOutputTree(join(directory, entry.name));
    } else {
      assert.ok(entry.isFile(), 'Build Output entry is not a regular file');
    }
  }
}

function resolvedManifest(workerDir, manifest) {
  assert.ok(
    manifest?.type === 'complete' || manifest?.type === 'partial',
    'recognized bundle manifest required'
  );
  assert.ok(manifest.mainModule, 'emitted main module');
  if (manifest.type === 'complete') return manifest;

  const bundle = join(workerDir, 'bundle');
  const inferred = Object.fromEntries(
    readdirSync(bundle, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:m?js|map)$/u.test(entry.name))
      .map((entry) => {
        const name = relative(bundle, join(entry.parentPath, entry.name))
          .split(sep)
          .join('/');
        return [name, { type: name.endsWith('.map') ? 'sourcemap' : 'esm' }];
      })
  );
  assert.ok(
    Object.hasOwn(inferred, manifest.mainModule) &&
      inferred[manifest.mainModule].type === 'esm',
    'partial manifest entry must be an emitted ES module'
  );
  return {
    ...manifest,
    modules: { ...inferred, ...manifest.modules },
  };
}

/** Read the default Worker of an emitted Build Output tree, rejecting escapes. */
export function readBuildOutputConfig(
  appDir,
  { verifyEntrypoint = false } = {}
) {
  assert.ok(
    lstatSync(resolve(appDir)).isDirectory(),
    'Build Output app directory'
  );
  const root = realpathSync(resolve(appDir));
  let directory = root;
  for (const part of ['.cloudflare', 'output', 'v1', 'workers', 'default']) {
    directory = join(directory, part);
    assert.ok(lstatSync(directory).isDirectory(), 'Build Output directory');
  }
  const workersDir = dirname(directory);
  const output = realpathSync(dirname(workersDir));
  // Preview trusts the build output writer. Vault deploy verifies a separate
  // private no-follow snapshot and publishes from that same tree.
  requireRegularOutputTree(output);
  assert.deepEqual(
    readdirSync(workersDir).sort(),
    ['default'],
    'Build Output must contain only the default Worker'
  );
  const rootConfig = JSON.parse(
    readRegularFileSync(join(output, 'config.json'), { encoding: 'utf8' })
  );
  const worker = JSON.parse(
    readRegularFileSync(join(directory, 'worker.config.json'), {
      encoding: 'utf8',
    })
  );
  worker.manifest = resolvedManifest(directory, worker.manifest);
  if (verifyEntrypoint) {
    requireBundleFile(directory, worker.manifest.mainModule);
  } else {
    const modules = Object.keys(worker.manifest.modules ?? {});
    const bundle = lstatSync(join(directory, 'bundle'), {
      throwIfNoEntry: false,
    });
    if (bundle || modules.length) {
      for (const name of new Set([worker.manifest.mainModule, ...modules])) {
        requireBundleFile(directory, name);
      }
    } else {
      bundleFileParts(worker.manifest.mainModule);
    }
  }
  const { producer: _producer, settings = {}, ...context } = rootConfig;
  assert.ok(
    !Object.hasOwn(context, 'accountId'),
    'expected v1 account settings'
  );
  assert.ok(
    settings && typeof settings === 'object' && !Array.isArray(settings),
    'expected a Build Output settings object'
  );
  const reserved = new Set([
    'buildContext',
    'producer',
    'settings',
    'worker',
    '__proto__',
  ]);
  assert.ok(
    !Object.hasOwn(context, 'worker') &&
      !Object.keys(settings).some(
        (key) => reserved.has(key) || Object.hasOwn(context, key)
      ),
    'Build Output settings collide with a reserved field'
  );
  return { ...context, ...settings, worker };
}

export function assertBuildOutputParity(appDir, baselinePath, accountId) {
  const baseline = readJson(baselinePath);
  const emitted = readBuildOutputConfig(appDir);
  if (accountId !== undefined) {
    assert.ok(accountId.trim(), 'CLOUDFLARE_ACCOUNT_ID is required');
    assert.ok(
      emitted.accountId === accountId,
      'deployment account must match emitted accountId'
    );
  }
  assert.equal(emitted.buildContext?.mode, 'production', 'production build');
  assert.equal(emitted.buildContext?.isPreview, false, 'non-preview build');
  assertDeploymentIdentity(normalizeCfConfig(emitted), baseline.identity);
  return baseline.identity;
}

export function assertDeploymentIdentity(actual, expected, message) {
  const { accountId: actualAccount, ...actualSettings } = actual;
  const { accountId: expectedAccount, ...expectedSettings } = expected;
  assert.ok(
    actualAccount === expectedAccount,
    'deployment account must match the qualified account'
  );
  assert.deepEqual(actualSettings, expectedSettings, message);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [appDir, baselinePath, accountId] = process.argv.slice(2);
  assert.ok(appDir && baselinePath, 'usage: <app-dir> <baseline.json>');
  const identity = assertBuildOutputParity(appDir, baselinePath, accountId);
  console.log(
    `${relative(REPO_ROOT, resolve(appDir))}: emitted Build Output matches ` +
      `${identity.name} deployment identity`
  );
}
