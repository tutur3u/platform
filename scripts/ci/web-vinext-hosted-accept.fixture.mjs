import { LEFTOVER_ACCEPT_REFUSED } from './web-vinext-hosted-accept.mjs';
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

export const AUTHOR = 'hosted-publisher';
export const DIGEST = 'd'.repeat(64);
export const NAMED = '00000000-0000-4000-8000-000000000002';
export const OTHER = '00000000-0000-4000-8000-000000000009';
export const SEAL_RUN = '47912778022';
export const REFUSED = new RegExp(LEFTOVER_ACCEPT_REFUSED, 'u');
export const INACTIVE_SECRETS = /Cannot verify secret inheritance/u;

export const WINDOW = Object.freeze({
  sealRunCreatedAt: '2026-12-07T20:40:00Z',
  runStartedAt: '2026-12-08T01:00:00Z',
});
export const serving = {
  ...structuredClone(current),
  metadata: { created_on: '2026-12-06T12:00:00Z', author_id: AUTHOR },
};
// The upload a stopped run left behind: tagged for this seal, never deployed.
export const named = (edit = () => {}) => {
  const next = version(NAMED, current.number + 1, NEXT, {
    'workers/message': `vinext ${FAMILY} ${NEXT}`,
    'workers/tag': DIGEST,
    'workers/triggered_by': 'version_upload',
  });
  next.metadata = { created_on: '2026-12-07T20:55:16Z', author_id: AUTHOR };
  edit(next);
  return next;
};
export const target = { family: FAMILY, digest: DIGEST, seal: { sha: NEXT } };
export const HEADERS_BYTES = header(NEXT);
// The sealed code modules plus the sealed Static Assets `_headers` file.
export const expectedModules = {
  'index.mjs': sha256(MODULE_BYTES),
  _headers: sha256(HEADERS_BYTES),
};
export const proof = (edit = () => {}) => {
  const value = {
    id: NAMED,
    target: structuredClone(target),
    current: structuredClone(serving),
    projected: named(),
    history: [deployment],
    recent: { items: [{ id: NAMED }, { id: current.id }] },
    expectedModules: { ...expectedModules },
    liveModules: { ...expectedModules },
    window: { ...WINDOW },
  };
  edit(value);
  return value;
};
export const moduleRead = (edit = () => {}) => {
  const result = {
    id: NAMED,
    main_module: 'index.mjs',
    modules: [
      {
        name: 'index.mjs',
        content_type: 'application/javascript+module',
        content_base64: Buffer.from(MODULE_BYTES).toString('base64'),
      },
      // The Workers API lists the Static Assets `_headers` file as a module.
      {
        name: '_headers',
        content_type: 'text/plain',
        content_base64: Buffer.from(HEADERS_BYTES).toString('base64'),
      },
    ],
  };
  edit(result);
  return result;
};

export const workerVersions = (result = moduleRead()) => ({
  [`${NAMED}?include=modules`]: result,
});
