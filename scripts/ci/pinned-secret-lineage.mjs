// The one reviewed history behind a serving version made outside the release
// pipeline: secret writes on a copy of a known build.
//
// A secret write deploys a copy of the newest version, so when a newer version
// existed that did not serve, the serving one was first copied to the top and
// the secrets were written there. gh446-secret-chain.mjs refuses such a
// history, because the copy is neither a secret write nor a release. Each
// record below names the exact versions of one such history, and
// `lineageProblem` proves it from the provider's answers:
// - every version from `versionId` back to `copyId` is a pure secret write;
// - the copy runs what `originalId` runs: same code, bindings and runtime;
// - every version from `originalId` back to `uploadId` is a pure secret write.
// The provider can give a copy another code mark (`etag`) than its original
// although every code module is the same. Such a record names both marks in
// `codeMarks`, and then only that exact pair, in that order, is the same code.
// Versions between the original and the copy never lead to the serving one.
//
// The provider shows secrets by name and type only, so a changed value stays
// invisible, as in gh446-secret-chain.mjs.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  SECRET_CHAIN_CHECKS,
  SECRET_CHAIN_LISTING,
  walkSecretChain,
} from './gh446-secret-chain.mjs';

/** From this instant on no record is accepted. */
const UNTIL = Date.parse('2026-12-31T00:00:00Z');

export const PINNED_LINEAGES = Object.freeze({
  'tuturuuu-infrastructure': Object.freeze({
    deploymentId: 'f12cd7b2-7218-4054-982c-1f7c9d26e1c7',
    versionId: '8080993a-335e-40cf-98c7-8f4fba379890',
    copyId: '9458d163-20f4-4ffa-976f-292111819a9c',
    originalId: '8ac705f3-c196-4f08-8eef-e55ffec6f6b3',
    uploadId: '2bb8baf4-f496-42f6-826e-adb0fd58a1d8',
    until: UNTIL,
  }),
  // The original is the hand upload its publisher pins.
  'tuturuuu-workspace': Object.freeze({
    deploymentId: '420fbd83-936b-477d-87ec-62803e9cf0ae',
    versionId: '7cbab14b-4426-4164-beaf-8dbb36f27c7b',
    copyId: '0d4cd5a6-4399-482e-9179-53a8247009cc',
    originalId: '2f109303-6d07-4e90-b26f-52e1b62523bd',
    uploadId: '2f109303-6d07-4e90-b26f-52e1b62523bd',
    // Every code module of both versions was compared byte for byte.
    codeMarks: Object.freeze({
      copy: '7ae4bdf28e0064447d4d1e96db5f81dcaa7aadc4f39b5e07091ee84ab5fb69a4',
      original:
        'c586b3194b3e25da587429296157bccdb3666cb2126bd975fba8f20da136802d',
    }),
    until: UNTIL,
  }),
});

const FAIL = {
  shape: 'Pinned copy has an unknown shape',
  script: 'Pinned copy runs other code',
  runtime: 'Pinned copy has another runtime',
  bindings: 'Pinned copy has other bindings',
};
const CHECKS = new Map([
  ...SECRET_CHAIN_CHECKS,
  ...Object.entries(FAIL).map(([key, text]) => [text, `pinned-copy-${key}`]),
]);
const VERSION = ['annotations', 'id', 'metadata', 'number', 'resources'];
const RESOURCES = ['bindings', 'script', 'script_runtime'];
const DEFAULT_HTML_HANDLING = 'auto-trailing-slash';

const plain = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const known = (value, fields) =>
  plain(value) && Object.keys(value).every((key) => fields.includes(key));

function scriptOf({ resources }) {
  assert.ok(plain(resources.script), FAIL.script);
  // How the version was made, not what it runs.
  const { last_deployed_from: _made, ...script } = resources.script;
  assert.ok(typeof script.etag === 'string' && script.etag !== '', FAIL.script);
  return script;
}

function bindingsOf({ resources }) {
  const list = resources.bindings;
  assert.ok(
    Array.isArray(list) &&
      list.every((item) => plain(item) && typeof item.name === 'string'),
    FAIL.bindings
  );
  const byName = new Map(list.map((item) => [item.name, item]));
  assert.ok(byName.size === list.length, FAIL.bindings);
  return byName;
}

/**
 * The copy's runtime as its original states it. The versions API writes the
 * provider's default for `assets.html_handling` out where an upload leaves it
 * unstated; exactly that one difference, in that direction, is no difference.
 */
function copiedRuntime(copy, original) {
  const runtime = structuredClone(copy.resources.script_runtime);
  const source = original.resources.script_runtime?.assets;
  if (
    plain(source) &&
    !Object.hasOwn(source, 'html_handling') &&
    runtime?.assets?.html_handling === DEFAULT_HTML_HANDLING
  )
    delete runtime.assets.html_handling;
  return runtime;
}

/**
 * Same script. A record without `codeMarks` needs equal code marks; one with
 * them needs exactly the two it names. Every other field must be equal.
 */
function sameScript(copy, original, codeMarks) {
  const [made, source] = [scriptOf(copy), scriptOf(original)];
  if (codeMarks) {
    if (made.etag !== codeMarks.copy || source.etag !== codeMarks.original)
      return false;
    made.etag = source.etag;
  }
  return isDeepStrictEqual(made, source);
}

/** `copy` runs exactly what `original` runs. */
function assertCopy(copy, original, codeMarks) {
  for (const version of [copy, original])
    assert.ok(
      known(version, VERSION) && known(version.resources, RESOURCES),
      FAIL.shape
    );
  assert.ok(sameScript(copy, original, codeMarks), FAIL.script);
  assert.ok(
    plain(original.resources.script_runtime) &&
      isDeepStrictEqual(
        copiedRuntime(copy, original),
        original.resources.script_runtime
      ),
    FAIL.runtime
  );
  assert.ok(
    isDeepStrictEqual(bindingsOf(copy), bindingsOf(original)),
    FAIL.bindings
  );
}

/**
 * Undefined when the provider's answers prove `lineage`, else the fixed name of
 * the check that refused. `items` is the version list, newest first;
 * `readVersion(id)` returns one version's detail and is asked once per id.
 */
export async function lineageProblem({ lineage, items, readVersion }) {
  const versions = new Map();
  const read = (id) => {
    if (!versions.has(id)) versions.set(id, readVersion(id));
    return versions.get(id);
  };
  const secretsOnly = async (from, to) => {
    if (from === to) return;
    const start = items.findIndex(({ id }) => id === from);
    await walkSecretChain({
      head: await read(from),
      listing: {
        items:
          start < 0 ? [] : items.slice(start, start + SECRET_CHAIN_LISTING),
      },
      readVersion: read,
      isRelease: ({ id }) => id === to,
      moduleDigests: async (id) => ({
        etag: (await read(id))?.resources?.script?.etag,
      }),
    });
  };
  try {
    const { versionId, copyId, originalId, uploadId, codeMarks } = lineage;
    await secretsOnly(versionId, copyId);
    const [copy, original] = [await read(copyId), await read(originalId)];
    assert.ok(copy?.id === copyId && original?.id === originalId, FAIL.shape);
    assertCopy(copy, original, codeMarks);
    await secretsOnly(originalId, uploadId);
    return undefined;
  } catch (error) {
    return CHECKS.get(error?.message) ?? 'pinned-lineage-refused';
  }
}

/**
 * The version to compare with an app's `handUploadedBaseline`: the serving
 * `version`, or the pinned upload when the pin carries a `lineage` that names
 * exactly `version`, ends at that upload, has not ended and is proven. In every
 * other case the answer is `version`, which the pin does not name, so the
 * refusal stands.
 */
export async function pinnedUpload({
  version,
  baseline,
  readVersion,
  readListing,
  now = Date.now,
  log = console.error,
}) {
  const lineage = baseline?.lineage;
  if (
    !lineage ||
    version !== lineage.versionId ||
    baseline.versionId !== lineage.uploadId ||
    !(now() < lineage.until)
  )
    return version;
  const listing = await readListing().catch(() => null);
  const items = Array.isArray(listing?.items) ? listing.items : [];
  const problem = await lineageProblem({ lineage, items, readVersion });
  log(`Pinned upload ${problem ? `not proven: ${problem}` : 'proven'}`);
  return problem ? version : lineage.uploadId;
}
