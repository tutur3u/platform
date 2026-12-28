// The reviewed histories behind serving versions made outside the release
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
  'tuturuuu-git': Object.freeze({
    deploymentId: '722e550b-16d6-49d0-845c-ea359811a6f7',
    versionId: 'e88fb8cb-8599-4dea-ace8-764847f43077',
    copyId: '26a1889f-96f3-4acd-8abb-4e8e65f9841b',
    // The copied build is the upload itself: no secret write lies between.
    originalId: '48bbb0ec-d930-4f1f-ace8-0305180c70a3',
    uploadId: '48bbb0ec-d930-4f1f-ace8-0305180c70a3',
    // Every code module of both versions was compared byte for byte.
    codeMarks: Object.freeze({
      copy: 'aa3872e08e566e4ee959b83bd094428489457269469e4d95f914f921d1abdf5d',
      original:
        '8dc02748e8c1b3911381aa639f30d29140a75157c44841dfee9cebe727e679da',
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
