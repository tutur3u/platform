#!/usr/bin/env node
// Operator CLI behind .github/workflows/shared-secret-write.yaml.
//
//   plan <secret> <environment> [scope]       destinations and rotation notes
//   preflight <secret> <environment> [scope]  every destination exists
//   write workers <secret> <environment> [scope]  value on stdin -> Workers
//   switch workers <secret> <environment> <current|next>  signer selection
//   verify <secret> <environment> [scope]     name + type readback
//
// `scope` is `all` (default) or `web`: `web` selects only the apps/web Workers
// and leaves the peer Workers alone, which is how an existing value
// is copied to a new web Worker without rotating it. `plan` needs no
// credentials and makes no request.
//
// The value is read from stdin only. Output names destinations and types,
// never a value. Credentials come from the environment by name:
// CLOUDFLARE_API_TOKEN. Nothing is written to Vercel.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertDeclaredIdentity,
  assertSecretValue,
  delegatedCommit,
  listWorkerSecrets,
  putWorkerSecret,
  putWorkerSwitch,
  servingVersionBindings,
  SWITCH_VALUES,
  readBack,
  unroutedExposure,
  verifyWorkerSecret,
  workerExists,
} from './shared-secret-api.mjs';
import { assertSlotFloors, onlyVersion } from './shared-secret-floor.mjs';
import { loggedFetch } from './shared-secret-log.mjs';
import { formatRotationPlan } from './shared-secret-rotation.mjs';
import { resolveSharedSecret } from './shared-secret-targets.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const COMMIT = /^[0-9a-f]{40}$/u;

/**
 * Whether `commit` contains `ancestor` in this checkout's history (the
 * workflow fetches it in full). A missing object or any git failure is false.
 */
export function gitContains(ancestor, commit, cwd = ROOT) {
  if (!COMMIT.test(ancestor) || !COMMIT.test(commit)) return false;
  const { status } = spawnSync(
    'git',
    ['merge-base', '--is-ancestor', ancestor, commit],
    { cwd, stdio: 'ignore', timeout: 30_000 }
  );
  return status === 0;
}

function requiredEnv(env, name) {
  assert.ok(env[name], `${name} is not set`);
  return env[name];
}

export async function preflight(plan, { env, fetchImpl = fetch, log }) {
  const token = requiredEnv(env, 'CLOUDFLARE_API_TOKEN');
  assert.ok(
    plan.workers.length > 0,
    `no Worker selected for ${plan.secret}; opt the vinext families in first`
  );
  for (const { name } of plan.workers) {
    assert.ok(
      await workerExists({ token, name, fetchImpl }),
      `Worker ${name} does not exist; publish it before writing its secret`
    );
    log(`worker ${name} present`);
  }
  if (!plan.refuseWhenBound) return;
  // Every target is read before any is written.
  for (const { name } of plan.workers)
    assert.ok(
      !(await boundNames({ token, name, fetchImpl })).includes(
        plan.refuseWhenBound
      ),
      `Worker ${name} already binds ${plan.refuseWhenBound}; minting ${plan.secret} again would reject tokens it signed`
    );
}

async function boundNames(request) {
  return (await listWorkerSecrets(request)).map((entry) => entry.name);
}

/** Writes the signer selection, in plan order (Web last). */
export async function switchSigner(
  plan,
  selection,
  { env, fetchImpl = fetch, log, contains = gitContains, now = Date.now }
) {
  assert.equal(plan.mode, 'switch', `${plan.secret} is not a switch`);
  assert.ok(
    SWITCH_VALUES.includes(selection),
    `selection must be ${SWITCH_VALUES.join(' or ')}`
  );
  const token = requiredEnv(env, 'CLOUDFLARE_API_TOKEN');
  if (selection === 'next')
    assert.ok(
      plan.blockers.length === 0,
      `the deployed version of these verifiers is not yet shown to resolve the accept-only slot: ${plan.blockers.map(({ worker }) => worker).join(', ')}`
    );
  await preflight(plan, { env, fetchImpl, log });
  // A deferred Worker keeps signing with `current` and is never written. It
  // verifies `next` tokens, so a switch to `next` needs it to hold the slot.
  const deferred = plan.deferred ?? [];
  for (const { worker } of deferred)
    assert.ok(
      !plan.workers.some(({ name }) => name === worker),
      `Worker ${worker} is deferred but listed as a switch target`
    );
  for (const { worker, reason } of deferred) {
    if (selection === 'next') {
      // The serving version signs and verifies, and a deferred Worker's
      // newest version is not the one serving, so the slot and the switch
      // are judged on the bindings of every serving version, a var of that
      // name included.
      // "Keeps signing with current" holds only while the switch is unbound
      // there: with it bound, the Worker signs with whatever it holds and a
      // later `current` would not reset it.
      const serving = (
        await servingVersionBindings({ token, name: worker, fetchImpl })
      ).map((bindings) => bindings.map(({ name }) => name));
      assert.ok(
        serving.every((names) => names.includes(plan.requireBound)),
        `deferred Worker ${worker} serves no ${plan.requireBound}; it would reject next tokens`
      );
      assert.ok(
        !serving.some((names) => names.includes(plan.secret)),
        `deferred Worker ${worker} serves a version binding ${plan.secret}; it would not keep signing with current`
      );
      // A staged newest version that binds the switch would sign with it
      // once deployed; this only ever refuses.
      assert.ok(
        !(await boundNames({ token, name: worker, fetchImpl })).includes(
          plan.secret
        ),
        `deferred Worker ${worker} already binds ${plan.secret} on its newest version; it would not keep signing with current`
      );
    }
    log(
      `deferred ${worker} not written, keeps signing with current: ${reason}`
    );
  }
  // Returning to `current` needs no slot, so a rollback is never held.
  if (selection === 'next')
    for (const { name } of plan.workers)
      assert.ok(
        (await boundNames({ token, name, fetchImpl })).includes(
          plan.requireBound
        ),
        `Worker ${name} has no ${plan.requireBound}; mint the slot first`
      );
  // A Worker left out of the slot would reject `next` tokens if it served.
  if (selection === 'next')
    for (const name of plan.unrouted ?? []) {
      const exposure = await unroutedExposure({ token, name, fetchImpl });
      assert.deepEqual(
        exposure,
        [],
        `Worker ${name} holds no slot but is reachable or bound: ${exposure.join(', ')}; retire it or remove the exposure first`
      );
      log(`unrouted ${name} not exposed`);
    }
  // A Worker that defers assurance to Web holds no slot; a build older than
  // its floor verified tokens itself and would reject `next` tokens.
  if (selection === 'next')
    for (const {
      worker: name,
      buildInfo,
      appName,
      floor,
      account,
      proof,
    } of plan.webDelegated ?? []) {
      const commit = await delegatedCommit({
        token,
        name,
        buildInfo,
        appName,
        account,
        proof,
        fetchImpl,
        now,
      });
      assert.ok(
        contains(floor, commit),
        `${name} serves a build not shown to contain ${floor}; it would verify next tokens itself`
      );
      log(
        `web-delegated ${name} serves ${commit}${proof ? ` (${proof}, account ${account.slice(0, 8)})` : ''}`
      );
    }
  // A verifier rolled back below its floor would ignore the slot and reject
  // `next` tokens.
  const reads = { token, fetchImpl, now, contains, log };
  if (selection === 'next')
    for (const { name } of plan.workers)
      await assertWritable(plan, name, reads);
  for (const { name, binding } of plan.workers) {
    // The writes before this one take time; read the target again right
    // before its own write deploys a copy of its newest version.
    if (selection === 'next') await assertWritable(plan, name, reads);
    await putWorkerSwitch({ token, name, binding, selection, fetchImpl });
    log(`wrote ${name}: ${binding}=${selection}`);
  }
}

/**
 * Refuses unless a secret write to `name` would deploy exactly what it serves,
 * and a slot verifier serves a release that contains its floor. A floor check
 * reads the serving version itself, so no target is read twice.
 */
async function assertWritable(plan, name, reads) {
  const floors = (plan.slotFloors ?? []).filter(
    ({ worker }) => worker === name
  );
  if (floors.length > 0) return assertSlotFloors(floors, reads);
  if (plan.newestServing) await onlyVersion({ ...reads, name });
}

export async function writeWorkers(
  plan,
  value,
  { env, fetchImpl = fetch, log, contains = gitContains, now = Date.now }
) {
  const token = requiredEnv(env, 'CLOUDFLARE_API_TOKEN');
  assert.ok(plan.mode !== 'switch', `${plan.secret} is a switch, not a value`);
  // Scope all replaces the value everywhere and is only for a minted value;
  // scope web copies the current value to the web Workers for any secret.
  assert.ok(
    plan.scope === 'web' || plan.mode === 'mint',
    `${plan.secret} is not minted here; copy it with scope web`
  );
  // A guarded mint checks every target again, even when preflight was skipped.
  if (plan.refuseWhenBound) await preflight(plan, { env, fetchImpl, log });
  const reads = { token, fetchImpl, now, contains, log };
  for (const { name } of plan.workers) await assertWritable(plan, name, reads);
  for (const { name, binding } of plan.workers) {
    await assertWritable(plan, name, reads);
    await putWorkerSecret({ token, name, binding, value, fetchImpl });
    log(`wrote ${name}: ${binding} (secret_text)`);
  }
}

export async function verify(plan, { env, fetchImpl = fetch, log, retry }) {
  const token = requiredEnv(env, 'CLOUDFLARE_API_TOKEN');
  for (const { name, binding } of plan.workers)
    log(
      await readBack(
        () => listWorkerSecrets({ token, name, fetchImpl }),
        (entries) => verifyWorkerSecret(entries, name, binding),
        retry
      )
    );
}

export async function main(
  argv,
  { env = process.env, fetchImpl: provider = fetch, readStdin } = {}
) {
  const [command, ...rest] = argv;
  assertDeclaredIdentity(env);
  const log = (line) => console.log(line);
  const fetchImpl = loggedFetch(provider, log);
  const retry = { attempts: 5, delayMs: 3000 };
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const plan = (secret, environment, scope = 'all') =>
    resolveSharedSecret({ secret, environment, root, scope });
  const stdin = () => assertSecretValue((readStdin ?? readValue)());
  if (command === 'plan') return log(formatRotationPlan(plan(...rest)));
  if (command === 'preflight')
    return preflight(plan(...rest), { env, fetchImpl, log });
  if (command === 'verify')
    return verify(plan(...rest), { env, fetchImpl, log, retry });
  if (command === 'switch') {
    const [kind, secret, environment, selection] = rest;
    assert.equal(kind, 'workers', 'usage: switch workers <secret> <env> <to>');
    return switchSigner(plan(secret, environment), selection, {
      env,
      fetchImpl,
      log,
    });
  }
  assert.equal(command, 'write', 'usage: plan|preflight|write|switch|verify');
  const [kind, ...target] = rest;
  assert.equal(kind, 'workers', 'usage: write workers <secret> <environment>');
  const resolved = plan(...target);
  const value = stdin();
  return writeWorkers(resolved, value, { env, fetchImpl, log });
}

function readValue() {
  return readFileSync(0, 'utf8');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    // Assertion messages are composed from trusted values; anything else
    // may quote provider data, so only its class name is reported.
    const detail =
      error instanceof assert.AssertionError
        ? error.message
        : `unexpected ${/^[A-Za-z]{1,40}$/.test(error?.name) ? error.name : 'error'}`;
    console.error(`Shared secret ${process.argv[2] ?? ''} failed: ${detail}`);
    process.exitCode = 1;
  }
}
