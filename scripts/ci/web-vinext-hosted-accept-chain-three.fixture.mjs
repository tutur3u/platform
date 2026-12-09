import assert from 'node:assert/strict';
import { assertLeftoverSource } from './web-vinext-hosted-accept-chain.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  MODULE_BYTES,
  NEXT,
  PRIOR,
  providerFixture,
  scriptSettings,
  settingsFor,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  AUTHOR,
  DIGEST,
  REFUSED,
  SEAL_RUN,
  serving,
} from './web-vinext-hosted-accept.fixture.mjs';
import {
  BOTTOM,
  EXTRA,
  RUN_STARTED,
  SECOND_CHUNK_BYTES,
  SECOND_DIGEST,
  SECOND_MODULE_BYTES,
  SECOND_RUN,
  SECOND_SHA,
  TOP,
} from './web-vinext-hosted-accept-chain.fixture.mjs';

/**
 * Three versions above serving, each from its own seal: L1 from the oldest
 * seal, L2 from a later seal, and C, the candidate a failed publish left on
 * top, from the dispatch seal (`SEAL_RUN`, the provider target's sha and
 * digest). Each seal has its own sha, tag, stamp and module set.
 */
export const L1 = BOTTOM;
export const L2 = TOP;
export const C = EXTRA;
export const FOURTH = '00000000-0000-4000-8000-0000000000b4';
export const FIFTH = '00000000-0000-4000-8000-0000000000b5';
export const CHAIN3 = `${L1}+${L2}+${C}`;
export const OLDEST_RUN = '48106748516';
export const OLDEST_SHA = 'b'.repeat(40);
export const OLDEST_DIGEST = '6'.repeat(64);
export const OLDEST_MODULE_BYTES = 'export default { seal: 1 };\n';
export const OLDEST_LIB_BYTES = 'export const lib = 1;\n';
export const DISPATCH_RUN = SEAL_RUN;
export const WINDOW3 = Object.freeze({
  sealRunCreatedAt: '2026-12-08T03:30:00Z',
  runStartedAt: RUN_STARTED,
});

const BUNDLE = 'output/v1/workers/default/bundle';
const ASSETS = 'output/v1/workers/default/assets';
const sealOf = (runId, sha, digest, createdAt, modules) => ({
  runId,
  sha,
  digest,
  createdAt,
  modules: { ...modules, _headers: header(sha) },
});
export const SEALS = Object.freeze({
  oldest: sealOf(
    OLDEST_RUN,
    OLDEST_SHA,
    OLDEST_DIGEST,
    '2026-12-07T19:00:00Z',
    {
      'index.mjs': OLDEST_MODULE_BYTES,
      'lib.mjs': OLDEST_LIB_BYTES,
    }
  ),
  middle: sealOf(
    SECOND_RUN,
    SECOND_SHA,
    SECOND_DIGEST,
    '2026-12-08T02:00:00Z',
    {
      'index.mjs': SECOND_MODULE_BYTES,
      'chunk.mjs': SECOND_CHUNK_BYTES,
    }
  ),
  dispatch: sealOf(DISPATCH_RUN, NEXT, DIGEST, WINDOW3.sealRunCreatedAt, {
    'index.mjs': MODULE_BYTES,
  }),
});
assert.equal(new Set(Object.values(SEALS).map((s) => s.runId)).size, 3);

const SEAL_OF = {
  [L1]: SEALS.oldest,
  [L2]: SEALS.middle,
  [C]: SEALS.dispatch,
  [FOURTH]: SEALS.dispatch,
  [FIFTH]: SEALS.dispatch,
};
const NUMBERS = { [L1]: 1, [L2]: 2, [C]: 3, [FOURTH]: 4, [FIFTH]: 5 };
const CREATED = {
  [L1]: '2026-12-07T20:55:16Z',
  [L2]: '2026-12-08T03:04:20Z',
  [C]: '2026-12-08T04:00:00Z',
  [FOURTH]: '2026-12-08T05:00:00Z',
  [FIFTH]: '2026-12-08T06:00:00Z',
};

const sealTargetOf = ({ sha, digest, modules }) => ({
  family: FAMILY,
  digest,
  seal: {
    sha,
    assetsDir: ASSETS,
    files: Object.fromEntries(
      Object.entries(modules).map(([name, bytes]) => [
        name === '_headers' ? `${ASSETS}/${name}` : `${BUNDLE}/${name}`,
        { sha256: sha256(bytes) },
      ])
    ),
  },
});

/** Prepared seals in the shape `loadLeftoverSeals` returns. */
export const chain3Seals = (keys = ['oldest', 'middle', 'dispatch']) =>
  keys.map((key) => {
    const seal = SEALS[key];
    return {
      runId: seal.runId,
      sha: seal.sha,
      createdAt: seal.createdAt,
      targets: { [FAMILY]: sealTargetOf(seal) },
    };
  });

/** A chain element built from its own seal. */
export const element3 = (id, edit = () => {}) => {
  const { sha, digest } = SEAL_OF[id];
  const next = version(id, current.number + NUMBERS[id], sha, {
    'workers/message': `vinext ${FAMILY} ${sha}`,
    'workers/tag': digest,
    'workers/triggered_by': 'version_upload',
  });
  next.metadata = { created_on: CREATED[id], author_id: AUTHOR };
  edit(next);
  return next;
};

const base64 = (text) => Buffer.from(text).toString('base64');
const TYPES = { _headers: 'text/plain' };

/** Module reads per element, each listing its own seal's module bytes. */
export const chain3ModuleReads = (edit = () => {}, ids = [L1, L2, C]) =>
  Object.fromEntries(
    ids.map((id) => {
      const result = {
        id,
        main_module: 'index.mjs',
        modules: Object.entries(SEAL_OF[id].modules).map(([name, bytes]) => ({
          name,
          content_type: TYPES[name] ?? 'application/javascript+module',
          content_base64: base64(bytes),
        })),
      };
      edit(id, result);
      return [`${id}?include=modules`, result];
    })
  );

/** Changes exactly one byte of one listed module, keeping its length. */
export const oneByte = (result, name) => {
  const module = result.modules.find((entry) => entry.name === name);
  const bytes = Buffer.from(module.content_base64, 'base64');
  bytes[bytes.length - 2] ^= 1;
  module.content_base64 = bytes.toString('base64');
};

/** Module difference counts per element when every byte matches. */
export const exactCounts = (ids = [L1, L2, C]) =>
  ids.map((id) => {
    const size = Object.keys(SEAL_OF[id].modules).length;
    return { expected: size, live: size, missing: 0, extra: 0, differing: 0 };
  });

/**
 * A provider whose readbacks show `ids` above serving with the live public
 * settings projecting the top only. `listed` is the provider's newest-first
 * version listing; it defaults to the chain followed by serving.
 */
export function chain3Fixture(
  t,
  {
    ids = [L1, L2, C],
    named = ids.join('+'),
    edit = () => {},
    reads,
    seals = chain3Seals(),
    listed,
    present = ids,
  } = {}
) {
  const versions = Object.fromEntries(present.map((id) => [id, element3(id)]));
  edit(versions);
  const top = versions[present.at(-1)];
  const fixture = providerFixture(t, {
    baseline: serving,
    projected: top,
    workerVersions: reads ?? chain3ModuleReads(() => {}, present),
    providerOptions: {
      acceptLeftovers: { [FAMILY]: named },
      acceptWindow: WINDOW3,
      leftoverSeals: seals,
    },
  });
  for (const map of [fixture.beforeUpload, fixture.afterUpload]) {
    for (const [id, value] of Object.entries(versions))
      map.set(`versions/${id}`, value);
  }
  const listing = listed ?? [...present].reverse().concat(serving.id);
  const count = named.split('+').length + 1;
  fixture.beforeUpload.set(
    `versions?per_page=${count}`,
    fixture.versions(...listing.slice(0, count))
  );
  return { ...fixture, versions };
}

export const refusal3 = (fixture) =>
  fixture.provider.snapshot(fixture.target).then(
    () => assert.fail('the chain was accepted'),
    (reason) => {
      assert.match(reason.message, REFUSED);
      return reason.leftoverAcceptance;
    }
  );

/**
 * `assertLeftoverSource` with the readbacks the provider passes, so a fault
 * on the top element reaches the chain checks instead of the provider's own
 * latest-upload projection, which runs first in snapshot.
 */
export function source3({
  ids = [L1, L2, C],
  edit = () => {},
  settings,
  seals = chain3Seals(),
  reads,
  history = [structuredClone(deployment)],
} = {}) {
  const versions = Object.fromEntries(ids.map((id) => [id, element3(id)]));
  edit(versions);
  const top = versions[ids.at(-1)];
  const moduleReads = reads ?? chain3ModuleReads(() => {}, ids);
  return assertLeftoverSource({
    named: ids.join('+'),
    leftoverSeals: seals,
    target: { family: FAMILY, digest: DIGEST, seal: { sha: NEXT } },
    window: WINDOW3,
    current: structuredClone(serving),
    currentSha: PRIOR,
    projected: top,
    settings: settings ?? settingsFor(top),
    scriptSettings,
    history,
    readVersion: async (id) => structuredClone(versions[id]),
    recent: async (count) => ({
      items: [...ids]
        .reverse()
        .concat(serving.id)
        .slice(0, count)
        .map((id) => ({ id })),
    }),
    readModules: async (id) =>
      structuredClone(moduleReads[`${id}?include=modules`]),
  });
}

export const sourceRefusal3 = (options) =>
  source3(options).then(
    () => assert.fail('the chain was accepted'),
    (error) => {
      assert.match(error.message, REFUSED);
      return error.leftoverAcceptance;
    }
  );
