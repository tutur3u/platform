#!/usr/bin/env node
// Operator CLI behind .github/workflows/supabase-service-key.yaml: a dedicated
// Supabase secret key with exactly one recipient Worker, chosen from the
// reviewed table in supabase-service-key-targets.json.
//
//   preflight   the recipient Worker exists and no key of that exact name does
//   create      creates the named secret key; the new value is the only
//               stdout, for the caller to capture into a variable
//   distinct    value on stdin -> compares the new key with every other
//               secret or legacy key by id and the provider's recorded hash
//               (no value is revealed); any equality stops the run before
//               the Worker write
//   put         value on stdin -> the binding on the recipient Worker
//   verify      name/id/type readback of the key and the Worker secret
//   revoke      deletes the key by its exact name and verifies its absence
//
// The key name comes from KEY_NAME and must be a row of the table. Credentials
// come from the environment by name: SUPABASE_KEY_MANAGEMENT_TOKEN and
// CLOUDFLARE_API_TOKEN (the family key helpers this file reuses read the
// Management token under another variable name, so `managementEnv` maps it
// and discards any other value of that variable). A value is never printed except by `create`.
//
// A Supabase secret key always acts as the service_role Postgres role. It
// bypasses RLS and cannot be narrowed; a dedicated key gives independent
// revocation and attribution, not least privilege.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertDeclaredIdentity,
  assertSecretValue,
  deleteSupabaseKey,
  listSupabaseKeys,
  readBack,
  verifySupabaseKey,
} from './shared-secret-api.mjs';
import { SUPABASE_PROJECT_REF } from './shared-secret-targets.mjs';
import {
  create,
  preflight,
  put,
  verify as verifyFamily,
} from './supabase-family-key.mjs';

export { create, preflight, put };

const TABLE_FILE = new URL(
  './supabase-service-key-targets.json',
  import.meta.url
);
const KEY_NAME = /^[a-z][a-z0-9-]{2,40}$/;
const WORKER_NAME = /^tuturuuu-[a-z0-9][a-z0-9-]{0,62}$/;
const BINDING_NAME = /^[A-Z][A-Z0-9_]{2,63}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

/** Validated copy of the reviewed target table. */
export function readTargetTable(text = readFileSync(TABLE_FILE, 'utf8')) {
  const { family, targets } = JSON.parse(text);
  assert.ok(KEY_NAME.test(family), 'invalid key family');
  const names = Object.keys(targets ?? {});
  assert.ok(names.length > 0, 'the target table is empty');
  for (const name of names) {
    const { worker, binding, ...rest } = targets[name];
    assert.ok(KEY_NAME.test(name), 'invalid key name in the target table');
    assert.ok(
      name === family || name.startsWith(`${family}-`),
      `${name} is outside the ${family} key family`
    );
    assert.ok(WORKER_NAME.test(worker), `invalid Worker for ${name}`);
    assert.ok(BINDING_NAME.test(binding), `invalid binding for ${name}`);
    assert.deepEqual(Object.keys(rest), [], `unexpected field for ${name}`);
  }
  return { family, targets };
}

/** The plan for one listed key name; anything else is refused. */
export function resolveServiceKeyPlan(keyName, table = readTargetTable()) {
  assert.ok(
    typeof keyName === 'string' && Object.hasOwn(table.targets, keyName),
    'KEY_NAME must be one of the listed key names'
  );
  const { worker, binding } = table.targets[keyName];
  return {
    projectRef: SUPABASE_PROJECT_REF,
    keyName,
    family: table.family,
    workers: [{ name: worker, binding, type: 'secret_text' }],
  };
}

const inFamily = (plan, name) =>
  typeof name === 'string' &&
  (name === plan.family || name.startsWith(`${plan.family}-`));

/**
 * Readback line naming the family's keys; fails when more than `max` exist.
 * A first create leaves exactly one, a rotation window at most two, and a
 * revoke at most one.
 */
function familyLine(plan, entries, max) {
  const names = entries
    .filter((entry) => inFamily(plan, entry.name))
    .map((entry) => entry.name)
    .sort();
  assert.ok(
    names.length <= max,
    `${plan.family}* has ${names.length} keys; at most ${max} allowed`
  );
  return `${plan.family}* keys: ${names.length} (${names.join(', ')})`;
}

export async function verify(plan, options) {
  await verifyFamily(plan, options);
  const { env, fetchImpl = fetch, log } = options;
  const max = plan.keyName === plan.family ? 1 : 2;
  log(
    await readBack(
      async () =>
        listSupabaseKeys({
          token: env.SUPABASE_ACCESS_TOKEN,
          ref: plan.projectRef,
          fetchImpl,
        }),
      (entries) => familyLine(plan, entries, max),
      options.retry
    )
  );
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Compares the new key with every other secret or legacy key the Management
 * API lists, by id and by the provider's recorded `hash` where it returns one.
 * The listing is requested without revealing values, and any `api_key` field in
 * it is ignored. A key with no recorded hash is compared by id only and
 * reported as `id-only`. Each comparison prints the other key's name and
 * `match` (distinct) or `MISMATCH` (equal), never a hash, an id or a value. Any
 * equality stops the run before a Worker write.
 */
export async function distinct(plan, value, { env, fetchImpl = fetch, log }) {
  assertSecretValue(value);
  const response = await fetchImpl(
    `https://api.supabase.com/v1/projects/${encodeURIComponent(plan.projectRef)}/api-keys?reveal=false`,
    {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`,
        accept: 'application/json',
      },
    }
  );
  assert.ok(
    response.ok,
    `Supabase key list failed with HTTP ${response.status}`
  );
  const keys = await response.json();
  assert.ok(Array.isArray(keys), 'Supabase key list unavailable');
  const mine = keys.filter((entry) => entry?.name === plan.keyName);
  assert.equal(
    mine.length,
    1,
    `Supabase key ${plan.keyName}: expected exactly one entry`
  );
  const own = sha256(value);
  let equal = 0;
  for (const entry of keys) {
    if (entry === mine[0] || !['secret', 'legacy'].includes(entry?.type))
      continue;
    const recorded = SHA256_HEX.test(entry.hash ?? '')
      ? entry.hash.toLowerCase()
      : undefined;
    const same =
      (typeof mine[0].id === 'string' && entry.id === mine[0].id) ||
      recorded === own;
    if (same) equal += 1;
    const verdict = same ? 'MISMATCH' : recorded ? 'match' : 'id-only';
    log(`compare ${String(entry.name).slice(0, 60)}: ${verdict}`);
  }
  assert.equal(equal, 0, 'dedicated MISMATCH: the new key equals another key');
  log('dedicated match');
}

/** Deletes the unique key of this exact name; a missing key is already revoked. */
export async function revoke(plan, { env, fetchImpl = fetch, log, retry }) {
  const request = {
    token: env.SUPABASE_ACCESS_TOKEN,
    ref: plan.projectRef,
    fetchImpl,
  };
  assert.ok(request.token, 'SUPABASE_KEY_MANAGEMENT_TOKEN is not set');
  const list = () => listSupabaseKeys(request);
  const keys = await list();
  const key = keys.find((entry) => entry.name === plan.keyName);
  if (!key) {
    log(`key ${plan.keyName} already absent`);
    log(familyLine(plan, keys, 1));
    return;
  }
  verifySupabaseKey(keys, plan.keyName);
  await deleteSupabaseKey({ ...request, id: key.id });
  log(
    await readBack(
      list,
      (entries) => {
        assert.ok(
          !entries.some(
            (entry) => entry.id === key.id || entry.name === plan.keyName
          ),
          `key ${plan.keyName} is still present`
        );
        return `key ${plan.keyName} revoked; ${familyLine(plan, entries, 1)}`;
      },
      retry
    )
  );
}

/**
 * The environment the reused helpers see: their Management token variable is
 * set from SUPABASE_KEY_MANAGEMENT_TOKEN alone, never from an inherited value.
 */
export function managementEnv(env) {
  const { SUPABASE_KEY_MANAGEMENT_TOKEN: token, ...rest } = env;
  const bridged = { ...rest };
  delete bridged.SUPABASE_ACCESS_TOKEN;
  return token === undefined
    ? bridged
    : { ...bridged, SUPABASE_ACCESS_TOKEN: token };
}

export async function main(
  argv,
  { env = process.env, fetchImpl = fetch, readStdin } = {}
) {
  const commands = [
    'preflight',
    'create',
    'distinct',
    'put',
    'verify',
    'revoke',
  ];
  const [command] = argv;
  assert.ok(
    argv.length === 1 && commands.includes(command),
    `usage: ${commands.join('|')}`
  );
  assertDeclaredIdentity(env);
  env = managementEnv(env);
  const log = (line) => console.log(line);
  const retry = { attempts: 5, delayMs: 3000 };
  const plan = resolveServiceKeyPlan(env.KEY_NAME);
  const stdin = () =>
    assertSecretValue((readStdin ?? (() => readFileSync(0, 'utf8')))());
  if (command === 'revoke') return revoke(plan, { env, fetchImpl, log, retry });
  if (command === 'preflight') return preflight(plan, { env, fetchImpl, log });
  if (command === 'create') {
    process.stdout.write(await create(plan, { env, fetchImpl }));
    return undefined;
  }
  if (command === 'distinct')
    return distinct(plan, stdin(), { env, fetchImpl, log });
  if (command === 'put') return put(plan, stdin(), { env, fetchImpl, log });
  return verify(plan, { env, fetchImpl, log, retry });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    const detail =
      error instanceof assert.AssertionError
        ? error.message
        : `unexpected ${/^[A-Za-z]{1,40}$/.test(error?.name) ? error.name : 'error'}`;
    console.error(
      `Supabase service key ${process.argv[2] ?? ''} failed: ${detail}`
    );
    process.exitCode = 1;
  }
}
