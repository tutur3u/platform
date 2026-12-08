import { sha256 } from './web-vinext-sealed-artifact.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  MODULE_BYTES,
  NEXT,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  AUTHOR,
  DIGEST,
  moduleRead,
  SEAL_RUN,
  serving,
} from './web-vinext-hosted-accept.fixture.mjs';

/** A two-version leftover chain above serving, both from one older seal. */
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
export const chainSeals = () => [
  {
    runId: SEAL_RUN,
    sha: NEXT,
    createdAt: SEAL_CREATED,
    targets: { [FAMILY]: structuredClone(sealTarget) },
  },
];
export const chainModules = {
  'index.mjs': sha256(MODULE_BYTES),
  _headers: sha256(header(NEXT)),
};

export const element = (id, edit = () => {}) => {
  const next = version(id, current.number + NUMBERS[id], NEXT, {
    'workers/message': `vinext ${FAMILY} ${NEXT}`,
    'workers/tag': DIGEST,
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

export const chainModuleReads = (edit = () => {}) =>
  Object.fromEntries(
    [BOTTOM, TOP].map((id) => [
      `${id}?include=modules`,
      moduleRead((result) => {
        result.id = id;
        edit(id, result);
      }),
    ])
  );
