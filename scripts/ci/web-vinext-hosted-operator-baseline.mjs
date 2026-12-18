import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  bindingMap,
  header,
  MESSAGE,
  normalizeCompatibilityFlags,
  previousSha,
  STAMP,
  TAG,
  TRIGGER,
  UUID,
} from './web-vinext-hosted-candidate.mjs';
import {
  sealedVersionModules,
  versionModuleDigests,
} from './web-vinext-hosted-accept.mjs';
import {
  prepareLeftoverSeals,
  readPreparedSeals,
} from './web-vinext-hosted-accept-chain.mjs';

/**
 * Serving versions an operator made by hand from a pipeline upload, changing
 * one text binding. Each entry is one-shot: the exact version, its exact
 * predecessor, the one binding value change and an expiry. A dispatch names
 * the entry as a second confirmation; the input never widens it. Rollback
 * of an admitted publish also needs the entry, so it stays until that publish
 * can no longer be rolled back.
 */
export const OPERATOR_BASELINES = Object.freeze([
  Object.freeze({
    family: 'api-core',
    version: '37abd487-518a-4cb7-a13c-cb357169d352',
    predecessor: 'ae496e45-02fd-467e-9a2e-ee3e6280d5f7',
    binding: 'ABUSE_GUARD_FAMILIES',
    from: 'proxy,ratelimit,integrity,replay',
    to: 'proxy,ratelimit,integrity,replay,live',
    // Fri 25 Dec 2026 23:59:59 ICT.
    until: '2026-12-25T16:59:59Z',
  }),
]);

// Fixed refusal text: no version bodies, binding values or headers. Only
// assert.ok carries it, because the other assertions append compared values.
export const OPERATOR_BASELINE_FAILURES = Object.freeze({
  input: 'Operator baseline input refused',
  expired: 'Operator baseline expired',
  read: 'Operator baseline read failed',
  serving: 'Operator baseline is not serving',
  latest: 'Operator baseline is not the latest upload',
  predecessor: 'Operator baseline predecessor differs',
  annotations: 'Operator baseline annotations differ',
  seal: 'Operator baseline seal differs',
  runtime: 'Operator baseline runtime differs',
  bindings: 'Operator baseline bindings differ',
  guardFamilies: 'Operator baseline guard families differ',
  modules: 'Operator baseline module bytes differ',
  changed: 'Operator baseline changed before upload',
  rollback: 'Operator baseline rollback identity differs',
});
const FAIL = OPERATOR_BASELINE_FAILURES;
export const OPERATOR_BASELINE_CHECKS = Object.freeze(
  Object.entries(FAIL).map(([key, text]) => [
    text,
    `operator-baseline-${key.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`,
  ])
);

const RUN_ID = /^[1-9]\d{0,19}$/u;
const SHA = /^[0-9a-f]{40}$/u;
// Fields of the legacy version readback, compared field by field; any other
// field refuses. metadata describes the upload, not the Worker.
const VERSION = ['annotations', 'id', 'metadata', 'number', 'resources'];
const RESOURCES = ['bindings', 'script', 'script_runtime'];
// Compared whole: assets carries the build header and routing.
const RUNTIME = [
  'assets',
  'compatibility_date',
  'compatibility_flags',
  'limits',
  'migration_tag',
  'usage_model',
];
// etag and last_deployed_from describe the upload, not the script.
const SCRIPT_COMPARED = [
  'handlers',
  'named_handlers',
  'placement',
  'placement_mode',
];
const SCRIPT = ['etag', 'last_deployed_from', ...SCRIPT_COMPARED];

const known = (value, fields) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => fields.includes(key));

/**
 * Admits `operator_baseline` (`<family>=<version uuid>`) and
 * `operator_baseline_seal_run_id` together, only for an independent release
 * that names no other recovery input, and only for a listed, unexpired entry.
 * Returns undefined when neither input is set.
 */
export function operatorBaselineInput(env, families, now = Date.now()) {
  return logged(() => admit(env, families, now));
}

/** Admission refusals precede any receipt, so the job log names the check. */
function logged(action) {
  try {
    return action();
  } catch (error) {
    const check = OPERATOR_BASELINE_CHECKS.find(
      ([text]) => text === error?.message
    );
    console.error(
      `Vinext operator baseline refused: ${check?.[1] ?? 'unclassified'}`
    );
    throw error;
  }
}

function admit(env, families, now) {
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return undefined;
  const named = String(env.VINEXT_OPERATOR_BASELINE ?? '').trim();
  const runId = String(env.VINEXT_OPERATOR_BASELINE_SEAL_RUN_ID ?? '').trim();
  if (named === '' && runId === '') return undefined;
  const match = /^([a-z][a-z-]*)=([0-9a-f-]{36})$/u.exec(named);
  const entry = OPERATOR_BASELINES.find(
    (item) => item.family === match?.[1] && item.version === match?.[2]
  );
  assert.ok(
    entry &&
      UUID.test(entry.version) &&
      RUN_ID.test(runId) &&
      // One family per run: a failure after upload leaves a new latest
      // version, which ends this entry, so no other family may share it.
      families.length === 1 &&
      families[0] === entry.family &&
      env.VINEXT_INDEPENDENT_RELEASE === 'true' &&
      !env.VINEXT_ROLLBACK_RUN_ID &&
      !String(env.VINEXT_ACCEPT_LEFTOVERS ?? '').trim() &&
      !String(env.VINEXT_LEFTOVER_SEAL_RUN_IDS ?? '').trim(),
    FAIL.input
  );
  assertUnexpired(entry, now);
  return { entry, runId };
}

function assertUnexpired(entry, now) {
  assert.ok(now <= Date.parse(entry.until), FAIL.expired);
}

/** Verifies the predecessor's attested seal into the prepared plan. */
export function prepareOperatorBaseline(
  env,
  families,
  { now = Date.now(), ...options }
) {
  const input = operatorBaselineInput(env, families, now);
  if (!input) return {};
  const { leftoverSeals } = prepareLeftoverSeals([input.runId], options);
  return { operatorBaselineSeal: leftoverSeals[0] };
}

/** Re-reads the prepared seal and returns the provider hook, if admitted. */
export function loadOperatorBaseline(plan, directory, env, now = Date.now) {
  return logged(() => load(plan, directory, env, now));
}

function load(plan, directory, env, now) {
  const families = Object.keys(plan?.families ?? {});
  const input = operatorBaselineInput(env, families, now());
  if (!input) {
    assert.ok(plan?.operatorBaselineSeal === undefined, FAIL.input);
    return undefined;
  }
  assert.ok(plan?.operatorBaselineSeal?.runId === input.runId, FAIL.seal);
  const [seal] = readPreparedSeals([plan.operatorBaselineSeal], directory);
  return operatorBaseline(input.entry, seal, now);
}

/**
 * The provider hook for one entry: `prove` returns the build SHA the named
 * version serves, and `recheck` repeats the whole snapshot right before the
 * first upload and refuses any change.
 */
export function operatorBaseline(entry, seal, now = Date.now) {
  return {
    family: entry.family,
    prove: (context) => proveOperatorBaseline(entry, seal, context, now()),
    recheck(before, again) {
      assert.ok(
        again.deployment.id === before.deployment.id &&
          again.version.id === before.version.id &&
          again.latestId === before.latestId &&
          again.sha === before.sha,
        FAIL.changed
      );
    },
  };
}

async function read(action) {
  try {
    return await action();
  } catch {
    throw new Error(FAIL.read);
  }
}

/**
 * Proves the serving version is the listed operator edit of a pipeline upload:
 * same runtime, script, bindings and module bytes as the predecessor's seal,
 * except the one listed binding value, which the new seal also emits.
 */
export async function proveOperatorBaseline(entry, seal, context, now) {
  const { target, deployment, current, latestId, reads } = context;
  assert.ok(target.family === entry.family, FAIL.input);
  assertUnexpired(entry, now);
  assert.ok(
    current.id === entry.version &&
      isDeepStrictEqual(deployment.versions, [
        { version_id: entry.version, percentage: 100 },
      ]),
    FAIL.serving
  );
  assert.ok(latestId === entry.version, FAIL.latest);
  const recent = await read(() => reads.recent(2));
  const previous = await read(() => reads.readVersion(entry.predecessor));
  assert.ok(
    isDeepStrictEqual(
      recent?.items?.map(({ id }) => id),
      [entry.version, entry.predecessor]
    ) &&
      previous?.id === entry.predecessor &&
      Number.isSafeInteger(current.number) &&
      previous.number === current.number - 1,
    FAIL.predecessor
  );
  const sealed = seal?.targets?.[entry.family];
  assert.ok(sealed && seal.sha === sealed.seal?.sha, FAIL.seal);
  assert.ok(
    !Object.hasOwn(current.annotations ?? {}, MESSAGE) &&
      !Object.hasOwn(current.annotations ?? {}, TAG),
    FAIL.annotations
  );
  let sha;
  try {
    sha = previousSha(target, previous);
  } catch {
    throw new Error(FAIL.annotations);
  }
  assert.ok(
    sha === seal.sha &&
      isDeepStrictEqual(previous.annotations, {
        [MESSAGE]: `vinext ${entry.family} ${seal.sha}`,
        [TAG]: sealed.digest,
        [TRIGGER]: 'version_upload',
      }),
    FAIL.seal
  );
  assert.ok(known(current, VERSION) && known(previous, VERSION), FAIL.runtime);
  assertSameRuntime(current.resources, previous.resources);
  assertOneBindingChange(entry, current.resources, previous.resources);
  assertSealEmits(entry, target);
  const live = await read(async () =>
    versionModuleDigests(await reads.readModules(entry.version), entry.version)
  );
  assert.ok(
    isDeepStrictEqual(live, sealedVersionModules(sealed)),
    FAIL.modules
  );
  return sha;
}

function assertSameRuntime(current, previous) {
  assert.ok(
    [current, previous].every(
      (resources) =>
        known(resources, RESOURCES) &&
        known(resources.script_runtime, RUNTIME) &&
        known(resources.script, SCRIPT)
    ),
    FAIL.runtime
  );
  const runtime = ({ script_runtime }) => {
    try {
      return normalizeCompatibilityFlags(script_runtime);
    } catch {
      throw new Error(FAIL.runtime);
    }
  };
  const script = ({ script: value }) =>
    SCRIPT_COMPARED.map((field) => value[field]);
  assert.ok(
    isDeepStrictEqual(runtime(current), runtime(previous)) &&
      isDeepStrictEqual(script(current), script(previous)),
    FAIL.runtime
  );
}

function assertOneBindingChange(entry, current, previous) {
  let now;
  let before;
  try {
    now = bindingMap(current.bindings);
    before = bindingMap(previous.bindings);
  } catch {
    throw new Error(FAIL.bindings);
  }
  const changed = now[entry.binding];
  const prior = before[entry.binding];
  assert.ok(
    isDeepStrictEqual(Object.keys(changed ?? {}).sort(), [
      'name',
      'text',
      'type',
    ]) &&
      isDeepStrictEqual(Object.keys(prior ?? {}).sort(), [
        'name',
        'text',
        'type',
      ]) &&
      changed.type === 'plain_text' &&
      prior.type === 'plain_text',
    FAIL.bindings
  );
  assert.ok(
    prior.text === entry.from && changed.text === entry.to,
    FAIL.guardFamilies
  );
  const rest = (map) =>
    Object.fromEntries(
      Object.entries(map).filter(([name]) => name !== entry.binding)
    );
  assert.ok(isDeepStrictEqual(rest(now), rest(before)), FAIL.bindings);
}

/** A publish through this path must keep the listed value, not drop it. */
function assertSealEmits(entry, target) {
  let emitted;
  try {
    emitted = JSON.parse(
      readFileSync(
        join(target.dir, 'output/v1/workers/default/worker.config.json'),
        'utf8'
      )
    ).env?.[entry.binding];
  } catch {
    throw new Error(FAIL.read);
  }
  assert.ok(
    emitted?.type === 'text' && emitted.value === entry.to,
    FAIL.guardFamilies
  );
}

/**
 * The build a rollback restores when the prior version is a listed operator
 * edit. The proven SHA comes from the digest-checked publish receipt; the
 * version must still be that edit, carry no build annotations, and serve that
 * build in its header and stamp. Expiry does not apply: rollback must work.
 */
export function operatorBaselineRestoreSha(family, version, sha) {
  const listed = OPERATOR_BASELINES.some(
    (entry) => entry.family === family && entry.version === version?.id
  );
  let stamp;
  let headers;
  try {
    stamp = bindingMap(version.resources.bindings)[STAMP];
    headers = version.resources.script_runtime.assets.raw_headers;
  } catch {
    throw new Error(FAIL.rollback);
  }
  assert.ok(
    listed &&
      SHA.test(sha ?? '') &&
      !Object.hasOwn(version.annotations ?? {}, MESSAGE) &&
      !Object.hasOwn(version.annotations ?? {}, TAG) &&
      headers === header(sha) &&
      stamp?.type === 'plain_text' &&
      stamp.text === sha.slice(0, 12),
    FAIL.rollback
  );
  return sha;
}
