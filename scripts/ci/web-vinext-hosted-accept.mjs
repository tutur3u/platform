import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { message, MESSAGE, TAG, UUID } from './web-vinext-hosted-candidate.mjs';
import {
  assertSecretSource,
  sameUploader,
} from './web-vinext-hosted-leftover.mjs';
import { errorCategory } from './web-vinext-hosted-log.mjs';
import { BUNDLE_DIR, sha256 } from './web-vinext-sealed-artifact.mjs';
import { TRANSPORT_FAILED } from './web-vinext-hosted-upload-reconcile.mjs';

export const LEFTOVER_ACCEPT_REFUSED = 'Named leftover acceptance refused';
export const LEFTOVER_CHECKS = Object.freeze([
  'named',
  'latest',
  'directSuccessor',
  'undeployed',
  'sameUploader',
  'sealTag',
  'buildMessage',
  'moduleBytes',
  'createdInWindow',
]);
const MODULES_UNAVAILABLE = 'Version module inventory unavailable';
const READBACK_FAILED = 'Version module readback failed';
const INVALID_ENCODING = 'Invalid module encoding';
// Fixed provider-read failures that are safe to name in a log line.
export const READ_FAILURES = new Set([
  'Cloudflare request failed',
  'Cloudflare did not confirm the operation',
  TRANSPORT_FAILED,
  MODULES_UNAVAILABLE,
  READBACK_FAILED,
  INVALID_ENCODING,
]);
const ENTRY = 'index.mjs';
const SHA = /^[0-9a-f]{40}$/u;
const RUN_ID = /^[1-9]\d{0,19}$/u;
// A family names at most this many leftovers, bottom to top: three undeployed
// leftovers and the candidate a failed publish left on top of them. A longer
// chain is a stopped program, not a bigger cap.
export const MAX_LEFTOVER_CHAIN = 4;
// At most this many distinct seals; chain elements built from the same seal
// share one entry. Every seal, including the seal of this dispatch when the
// top elements were built from it, is listed explicitly.
export const MAX_LEFTOVER_SEALS = 3;

/**
 * Parses `accept_leftovers`: comma-separated `<family>=<version uuid>` pairs,
 * each naming one selected family once. A family may name an ordered chain of
 * at most `MAX_LEFTOVER_CHAIN` distinct versions, bottom to top, joined by
 * `+`. Empty input names nothing.
 */
export function parseAcceptLeftovers(input, families) {
  const text = String(input ?? '').trim();
  const accepted = {};
  if (text === '') return accepted;
  for (const entry of text.split(',')) {
    const match = /^([a-z][a-z-]*)=([0-9a-f-]{36}(?:\+[0-9a-f-]{36})*)$/u.exec(
      entry.trim()
    );
    const chain = match?.[2].split('+') ?? [];
    assert.ok(
      match &&
        chain.length <= MAX_LEFTOVER_CHAIN &&
        chain.every((id) => UUID.test(id)) &&
        new Set(chain).size === chain.length,
      'Invalid accept_leftovers entry'
    );
    const [, family, id] = match;
    assert.ok(
      families.includes(family),
      'accept_leftovers names a family outside the allowlist'
    );
    assert.ok(
      !Object.hasOwn(accepted, family),
      'Duplicate family in accept_leftovers'
    );
    accepted[family] = id;
  }
  return accepted;
}

/**
 * Parses `leftover_seal_run_ids`: at most `MAX_LEFTOVER_SEALS` comma-separated,
 * distinct seal run IDs that a named leftover chain was uploaded from. Empty
 * input names none.
 */
export function parseLeftoverSealRunIds(input) {
  const text = String(input ?? '').trim();
  if (text === '') return [];
  const ids = text.split(',').map((id) => id.trim());
  assert.ok(
    ids.length <= MAX_LEFTOVER_SEALS &&
      ids.every((id) => RUN_ID.test(id)) &&
      new Set(ids).size === ids.length,
    'Invalid leftover_seal_run_ids'
  );
  return ids;
}

export const formatAcceptLeftovers = (accepted) =>
  Object.entries(accepted)
    .map(([family, id]) => `${family}=${id}`)
    .join(',');

/**
 * Named acceptance exists only for a manual production republish of an exact
 * `sha` and `seal_run_id`. Other triggers never read the input. A chain of
 * more than one leftover needs `leftover_seal_run_ids`, and seal run IDs need
 * a named leftover.
 */
export function acceptLeftoversInput(env, families) {
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return {};
  const accepted = parseAcceptLeftovers(env.VINEXT_ACCEPT_LEFTOVERS, families);
  const seals = parseLeftoverSealRunIds(env.VINEXT_LEFTOVER_SEAL_RUN_IDS);
  const named = Object.keys(accepted).length > 0;
  if (named || seals.length > 0) {
    assert.ok(
      named &&
        env.VINEXT_INDEPENDENT_RELEASE !== 'true' &&
        !env.VINEXT_ROLLBACK_RUN_ID &&
        SHA.test(env.VINEXT_PRODUCTION_SHA ?? '') &&
        RUN_ID.test(env.VINEXT_SEAL_RUN_ID ?? ''),
      'accept_leftovers requires the sha and seal_run_id production republish inputs'
    );
    assert.ok(
      seals.length > 0 ||
        Object.values(accepted).every((chain) => !chain.includes('+')),
      'A leftover chain requires leftover_seal_run_ids'
    );
  }
  return accepted;
}

/** The admitted `leftover_seal_run_ids`, after the full admission check. */
export function leftoverSealRunIds(env, families) {
  acceptLeftoversInput(env, families);
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return [];
  return parseLeftoverSealRunIds(env.VINEXT_LEFTOVER_SEAL_RUN_IDS);
}

/**
 * The acceptance window's GitHub times, from this job's Actions API reads:
 * the seal run's `created_at` from the provenance read of `seal_run_id`, and
 * this run's `run_started_at`. A missing value stays null and refuses.
 */
export function readAcceptWindow({ sealRun, currentRunId, gh }) {
  assert.match(String(currentRunId ?? ''), RUN_ID, 'Invalid current run ID');
  const run = gh([
    'api',
    `repos/tutur3u/platform/actions/runs/${currentRunId}`,
  ]);
  assert.ok(
    String(run?.id) === String(currentRunId) && run.run_attempt === 1,
    'Current run identity unavailable'
  );
  return {
    sealRunCreatedAt: sealRun?.created_at ?? null,
    runStartedAt: run.run_started_at ?? null,
  };
}

// Static Assets configuration files. The Workers API lists them in
// `?include=modules` as `text/plain` modules alongside the code modules.
export const ASSET_CONFIG_FILES = Object.freeze(['_headers', '_redirects']);
const ASSET_CONFIG_TYPE = 'text/plain';

/**
 * Maps a Workers API `?include=modules` version to sha256 digests of every
 * listed module. Static Assets configuration entries must be `text/plain`.
 */
export function versionModuleDigests(result, id) {
  assert.ok(
    result?.id === id &&
      result.main_module === ENTRY &&
      Array.isArray(result.modules),
    MODULES_UNAVAILABLE
  );
  const found = new Map();
  for (const module of result.modules) {
    const name = module?.name;
    const content = module?.content_base64;
    assert.ok(
      typeof name === 'string' &&
        name !== '' &&
        !found.has(name) &&
        typeof content === 'string' &&
        (!ASSET_CONFIG_FILES.includes(name) ||
          module.content_type === ASSET_CONFIG_TYPE),
      MODULES_UNAVAILABLE
    );
    const bytes = Buffer.from(content, 'base64');
    assert.equal(bytes.toString('base64'), content, INVALID_ENCODING);
    found.set(name, sha256(bytes));
  }
  return Object.fromEntries(found);
}

export async function readVersionModules({ fetcher, url, headers }) {
  const response = await fetcher(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  assert.ok(response.ok, READBACK_FAILED);
  const data = await response.json();
  assert.equal(data?.success, true, READBACK_FAILED);
  return data.result;
}

/** The sealed bundle's module digests, keyed by Workers module name. */
export const sealedModules = (target) =>
  Object.fromEntries(
    Object.entries(target.seal.files)
      .filter(
        ([path]) =>
          path.startsWith(BUNDLE_DIR + '/') && /\.(?:m?js|wasm)$/u.test(path)
      )
      .map(([path, file]) => [path.slice(BUNDLE_DIR.length + 1), file.sha256])
  );

/**
 * Every module the Workers API lists for a version built from this seal: the
 * sealed code modules plus each sealed Static Assets configuration file, all
 * keyed by their listed name with the sealed sha256.
 */
export function sealedVersionModules(target) {
  const expected = sealedModules(target);
  const { assetsDir, files } = target.seal;
  if (typeof assetsDir !== 'string' || assetsDir === '') return expected;
  for (const name of ASSET_CONFIG_FILES) {
    const file = files[`${assetsDir}/${name}`];
    if (file) expected[name] = file.sha256;
  }
  return expected;
}

/** Counts of how a listed module map differs from the expected one. */
export function moduleDifference(expected = {}, live) {
  if (live === undefined) return null;
  const names = new Set([...Object.keys(expected), ...Object.keys(live)]);
  const count = { expected: 0, live: 0, missing: 0, extra: 0, differing: 0 };
  for (const name of names) {
    const inExpected = Object.hasOwn(expected, name);
    const inLive = Object.hasOwn(live, name);
    if (inExpected) count.expected += 1;
    if (inLive) count.live += 1;
    if (!inLive) count.missing += 1;
    else if (!inExpected) count.extra += 1;
    else if (live[name] !== expected[name]) count.differing += 1;
  }
  return count;
}

const time = (value) =>
  typeof value === 'string' ? Date.parse(value) : Number.NaN;

/**
 * The named version was uploaded after the serving version, no earlier than
 * the seal run was created, and no later than this run started. The seal run
 * and this run's times come from this job's Actions API reads. A missing or
 * unparsable time fails the check.
 */
export function createdInWindow({ current, projected, window }) {
  const created = time(projected?.metadata?.created_on);
  const serving = time(current?.metadata?.created_on);
  const sealRun = time(window?.sealRunCreatedAt);
  const runStart = time(window?.runStartedAt);
  return (
    [created, serving, sealRun, runStart].every(Number.isFinite) &&
    serving < created &&
    sealRun <= created &&
    created <= runStart
  );
}

/**
 * Every fixed check a named leftover must pass. `liveModules` is the digest
 * map read from the provider for the named version; when it is absent the
 * byte check fails.
 */
export function namedLeftoverChecks({
  id,
  target,
  current,
  projected,
  history,
  recent,
  expectedModules,
  liveModules,
  window,
}) {
  const listed = recent?.items?.map((item) => item?.id);
  return {
    named: UUID.test(id ?? '') && projected?.id === id && current?.id !== id,
    latest: isDeepStrictEqual(listed, [id, current?.id]),
    directSuccessor:
      Number.isSafeInteger(current?.number) &&
      projected?.number === current.number + 1,
    undeployed:
      Array.isArray(history) &&
      history.length > 0 &&
      history.every(
        (deployment) =>
          Array.isArray(deployment?.versions) &&
          deployment.versions.every((entry) => entry?.version_id !== id)
      ),
    sameUploader: Boolean(
      projected && current && sameUploader(projected, current)
    ),
    sealTag:
      typeof target?.digest === 'string' &&
      projected?.annotations?.[TAG] === target.digest,
    buildMessage:
      typeof target?.seal?.sha === 'string' &&
      projected?.annotations?.[MESSAGE] === message(target),
    moduleBytes:
      Object.keys(expectedModules ?? {}).length > 0 &&
      liveModules !== undefined &&
      isDeepStrictEqual(liveModules, expectedModules),
    createdInWindow: createdInWindow({ current, projected, window }),
  };
}

export const acceptsNamedLeftover = (checks) =>
  LEFTOVER_CHECKS.every((name) => checks?.[name] === true);

/**
 * Establishes where the latest version's secrets come from before an upload
 * inherits them. An unnamed family needs a recorded rollback or a failed run's
 * receipt. A family named in `accept_leftovers` instead needs its named
 * version to be the undeployed direct successor of the serving version, from
 * the same uploader, tagged for this seal, serving the sealed module bytes and
 * created inside the seal-to-run window. The caller runs
 * `assertSettingsProjection` first, so the named version's binding names,
 * types and secret names already equal the serving version's.
 *
 * Secret values are not readable. They are proven by the version chain: a
 * secret write creates a new version, so `latest == [named, serving]` with the
 * named version as serving's direct successor leaves no secret write between
 * them. The named version therefore carries serving's secret values, and the
 * candidate uploaded on top of it with strict inheritance carries them too.
 * Returns the acceptance evidence for a named family.
 */
export async function assertLatestSource({
  named,
  target,
  current,
  projected,
  projectedSha,
  history,
  recent,
  expectedModules,
  readModules,
  failedReceipts,
  window,
}) {
  const { family } = target;
  if (named === undefined) {
    if (
      projected.id !== current.id &&
      current.resources.bindings.some(
        ({ type }) => type === 'secret_text' || type === 'secret_key'
      )
    ) {
      await assertSecretSource(
        {
          family,
          current,
          projected,
          projectedSha,
          history,
          recent: await recent(),
        },
        failedReceipts
      );
    }
    return undefined;
  }
  const proof = { id: named, target, current, projected, history, window };
  proof.expectedModules = expectedModules;
  let phase = 'recent';
  try {
    proof.recent = await recent();
    const structural = namedLeftoverChecks(proof);
    if (
      LEFTOVER_CHECKS.every(
        (name) => name === 'moduleBytes' || structural[name]
      )
    ) {
      phase = 'modules';
      proof.liveModules = versionModuleDigests(await readModules(named), named);
    }
  } catch (error) {
    // An unreadable listing or module set leaves its check unproven.
    console.warn(
      `Vinext ${family}: named leftover ${phase} read unavailable (${errorCategory(error, READ_FAILURES)})`
    );
  }
  const checks = namedLeftoverChecks(proof);
  const evidence = {
    version: named,
    accepted: acceptsNamedLeftover(checks),
    checks,
    window: {
      createdOn: projected?.metadata?.created_on ?? null,
      servingCreatedOn: current?.metadata?.created_on ?? null,
      sealRunCreatedAt: window?.sealRunCreatedAt ?? null,
      runStartedAt: window?.runStartedAt ?? null,
    },
    modules: moduleDifference(expectedModules, proof.liveModules),
  };
  if (!evidence.accepted) {
    throw Object.assign(new Error(LEFTOVER_ACCEPT_REFUSED), {
      leftoverAcceptance: evidence,
    });
  }
  return evidence;
}
