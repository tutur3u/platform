import assert from 'node:assert/strict';
import { sha256 } from './web-vinext-sealed-artifact.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  MODULE_BYTES,
  NEXT,
  providerFixture,
  STAMP,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  AUTHOR,
  DIGEST,
  moduleRead,
  SEAL_RUN,
  serving,
} from './web-vinext-hosted-accept.fixture.mjs';

/**
 * A two-version leftover chain above serving. By default both elements come
 * from one older seal; the `second` option builds the top from a later seal.
 */
export const BOTTOM = '00000000-0000-4000-8000-0000000000b1';
export const TOP = '00000000-0000-4000-8000-0000000000b2';
export const EXTRA = '00000000-0000-4000-8000-0000000000b3';
export const CHAIN = `${BOTTOM}+${TOP}`;
export const SEAL_CREATED = '2026-12-07T20:33:33Z';
export const RUN_STARTED = '2026-12-08T10:00:00Z';
export const CHAIN_WINDOW = Object.freeze({
  sealRunCreatedAt: '2026-12-08T09:00:00Z',
  runStartedAt: RUN_STARTED,
});
const CREATED = {
  [BOTTOM]: '2026-12-07T20:55:16Z',
  [TOP]: '2026-12-08T03:04:20Z',
  [EXTRA]: '2026-12-08T04:00:00Z',
};
const NUMBERS = { [BOTTOM]: 1, [TOP]: 2, [EXTRA]: 3 };

export const sealTarget = Object.freeze({
  family: FAMILY,
  digest: DIGEST,
  seal: {
    sha: NEXT,
    assetsDir: 'output/v1/workers/default/assets',
    files: {
      'output/v1/workers/default/bundle/index.mjs': {
        sha256: sha256(MODULE_BYTES),
      },
      'output/v1/workers/default/assets/_headers': {
        sha256: sha256(header(NEXT)),
      },
    },
  },
});

/** A later seal with its own sha, tag, stamp and module set. */
export const SECOND_SHA = 'f'.repeat(40);
export const SECOND_DIGEST = '5'.repeat(64);
export const SECOND_RUN = '47912778099';
export const SECOND_SEAL_CREATED = '2026-12-08T02:00:00Z';
export const SECOND_MODULE_BYTES = 'export default { seal: 2 };\n';
export const SECOND_CHUNK_BYTES = 'export const chunk = 2;\n';
export const secondSealTarget = Object.freeze({
  family: FAMILY,
  digest: SECOND_DIGEST,
  seal: {
    sha: SECOND_SHA,
    assetsDir: 'output/v1/workers/default/assets',
    files: {
      'output/v1/workers/default/bundle/index.mjs': {
        sha256: sha256(SECOND_MODULE_BYTES),
      },
      'output/v1/workers/default/bundle/chunk.mjs': {
        sha256: sha256(SECOND_CHUNK_BYTES),
      },
      'output/v1/workers/default/assets/_headers': {
        sha256: sha256(header(SECOND_SHA)),
      },
    },
  },
});
const FIRST_SEAL = { sha: NEXT, digest: DIGEST };
export const SECOND_SEAL = { sha: SECOND_SHA, digest: SECOND_DIGEST };

export const chainSeals = ({ second = false } = {}) => [
  {
    runId: SEAL_RUN,
    sha: NEXT,
    createdAt: SEAL_CREATED,
    targets: { [FAMILY]: structuredClone(sealTarget) },
  },
  ...(second
    ? [
        {
          runId: SECOND_RUN,
          sha: SECOND_SHA,
          createdAt: SECOND_SEAL_CREATED,
          targets: { [FAMILY]: structuredClone(secondSealTarget) },
        },
      ]
    : []),
];
export const chainModules = {
  'index.mjs': sha256(MODULE_BYTES),
  _headers: sha256(header(NEXT)),
};

export const element = (id, edit = () => {}, { sha, digest } = FIRST_SEAL) => {
  const next = version(id, current.number + NUMBERS[id], sha, {
    'workers/message': `vinext ${FAMILY} ${sha}`,
    'workers/tag': digest,
    'workers/triggered_by': 'version_upload',
  });
  next.metadata = { created_on: CREATED[id], author_id: AUTHOR };
  edit(next);
  return next;
};

/** Inputs to `leftoverChainChecks` under which every check holds. */
export const chainProof = (edit = () => {}) => {
  const value = {
    chain: [BOTTOM, TOP],
    family: FAMILY,
    current: structuredClone(serving),
    projected: element(TOP),
    elements: [element(BOTTOM), element(TOP)],
    projections: [true, true],
    history: [structuredClone(deployment)],
    recent: { items: [{ id: TOP }, { id: BOTTOM }, { id: current.id }] },
    seals: chainSeals(),
    liveModules: [{ ...chainModules }, { ...chainModules }],
    runStartedAt: RUN_STARTED,
  };
  edit(value);
  return value;
};

const base64 = (text) => Buffer.from(text).toString('base64');
const secondModuleRead = () => ({
  main_module: 'index.mjs',
  modules: [
    {
      name: 'index.mjs',
      content_type: 'application/javascript+module',
      content_base64: base64(SECOND_MODULE_BYTES),
    },
    {
      name: 'chunk.mjs',
      content_type: 'application/javascript+module',
      content_base64: base64(SECOND_CHUNK_BYTES),
    },
    {
      name: '_headers',
      content_type: 'text/plain',
      content_base64: base64(header(SECOND_SHA)),
    },
  ],
});

/** Module reads per element; `second` reads the top from the later seal. */
export const chainModuleReads = (edit = () => {}, { second = false } = {}) =>
  Object.fromEntries(
    [BOTTOM, TOP].map((id) => {
      const result = second && id === TOP ? secondModuleRead() : moduleRead();
      result.id = id;
      edit(id, result);
      return [`${id}?include=modules`, result];
    })
  );

export const bindingNamed = (element, name) =>
  element.resources.bindings.find((binding) => binding.name === name);
export const stampOf = (element) => bindingNamed(element, STAMP).text;

/**
 * A provider whose readbacks show the chain above serving, with the live
 * public settings projecting `projected` (the top by default). `second`
 * builds the top from the later seal and lists both seals.
 */
export function chainFixture(
  t,
  { edit = () => {}, reads, projected, options, second = false } = {}
) {
  const bottom = element(BOTTOM);
  const top = element(TOP, () => {}, second ? SECOND_SEAL : FIRST_SEAL);
  edit({ bottom, top });
  const latest = projected ?? top;
  const fixture = providerFixture(t, {
    baseline: serving,
    projected: latest,
    workerVersions: reads ?? chainModuleReads(() => {}, { second }),
    providerOptions: {
      acceptLeftovers: { [FAMILY]: CHAIN },
      acceptWindow: CHAIN_WINDOW,
      leftoverSeals: chainSeals({ second }),
      ...options,
    },
  });
  const listed = [latest, top, bottom]
    .filter((v, i, all) => all.findIndex((w) => w.id === v.id) === i)
    .map((v) => v.id);
  for (const map of [fixture.beforeUpload, fixture.afterUpload]) {
    map.set(`versions/${bottom.id}`, bottom);
    map.set(`versions/${top.id}`, top);
  }
  fixture.beforeUpload.set(
    'versions?per_page=3',
    fixture.versions(...listed.slice(0, 2), serving.id)
  );
  return { ...fixture, bottom, top };
}

export const refusal = (fixture) =>
  fixture.provider.snapshot(fixture.target).then(
    () => assert.fail('the chain was accepted'),
    (reason) => reason
  );
