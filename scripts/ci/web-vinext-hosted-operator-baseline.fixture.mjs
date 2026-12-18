import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPERATOR_BASELINES } from './web-vinext-hosted-operator-baseline.mjs';
import {
  header,
  MODULE_BYTES,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

/** The listed api-core operator edit and its predecessor, as readbacks. */
export const ENTRY = OPERATOR_BASELINES[0];
export const SEAL_SHA = '37b7f0e1c97968c49da35aa2ba109e960af1ae96';
export const SEAL_DIGEST = 'b'.repeat(64);
export const SEAL_RUN_ID = '50034969651';
export const NOW = Date.parse('2026-12-18T07:00:00Z');

export const predecessor = (entry = ENTRY, edit = () => {}) => {
  const value = version(entry.predecessor, 160, SEAL_SHA, {
    'workers/message': `vinext ${entry.family} ${SEAL_SHA}`,
    'workers/tag': SEAL_DIGEST,
    'workers/triggered_by': 'version_upload',
  });
  value.metadata = { created_on: '2026-12-17T11:10:00Z', source: 'wrangler' };
  value.resources.bindings.push({
    name: entry.binding,
    type: 'plain_text',
    text: entry.from,
  });
  edit(value);
  return value;
};

/** The operator's settings edit: one binding value, no build annotations. */
export const named = (entry = ENTRY, edit = () => {}) => {
  const value = predecessor(entry);
  value.id = entry.version;
  value.number = 161;
  value.annotations = { 'workers/triggered_by': 'upload' };
  value.metadata = { created_on: '2026-12-18T04:21:59Z', source: 'api' };
  value.resources.script.last_deployed_from = 'api';
  value.resources.bindings.find(({ name }) => name === entry.binding).text =
    entry.to;
  edit(value);
  return value;
};

export const modulesOf = (id, edit = () => {}) => {
  const result = {
    id,
    main_module: 'index.mjs',
    modules: [
      {
        name: 'index.mjs',
        content_type: 'application/javascript+module',
        content_base64: Buffer.from(MODULE_BYTES).toString('base64'),
      },
      {
        name: '_headers',
        content_type: 'text/plain',
        content_base64: Buffer.from(header(SEAL_SHA)).toString('base64'),
      },
    ],
  };
  edit(result);
  return result;
};

/** The predecessor's attested seal, as readPreparedSeals returns it. */
export const sealFor = (entry = ENTRY, edit = () => {}) => {
  const seal = {
    runId: SEAL_RUN_ID,
    sha: SEAL_SHA,
    targets: {
      [entry.family]: {
        family: entry.family,
        digest: SEAL_DIGEST,
        seal: {
          sha: SEAL_SHA,
          assetsDir: 'output/v1/workers/default/assets',
          files: {
            'output/v1/workers/default/bundle/index.mjs': {
              sha256: sha256(MODULE_BYTES),
            },
            'output/v1/workers/default/assets/_headers': {
              sha256: sha256(header(SEAL_SHA)),
            },
          },
        },
      },
    },
  };
  edit(seal);
  return seal;
};

/** A new seal's emitted config naming the binding value it will upload; null omits it. */
export function emittedTarget(t, entry = ENTRY, value = entry.to) {
  const dir = mkdtempSync(join(tmpdir(), 'vinext-operator-baseline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output/v1/workers/default');
  mkdirSync(output, { recursive: true });
  const env =
    value === null ? {} : { [entry.binding]: { type: 'text', value } };
  writeFileSync(join(output, 'worker.config.json'), JSON.stringify({ env }));
  return { family: entry.family, dir };
}

/** A proof context the provider would build from its snapshot reads. */
export function context(t, edit = () => {}) {
  const value = {
    entry: ENTRY,
    seal: sealFor(),
    target: emittedTarget(t),
    current: named(),
    previous: predecessor(),
    deployment: {
      id: '00000000-0000-4000-8000-0000000000d2',
      versions: [{ version_id: ENTRY.version, percentage: 100 }],
    },
    latestId: ENTRY.version,
    recent: { items: [{ id: ENTRY.version }, { id: ENTRY.predecessor }] },
    modules: modulesOf(ENTRY.version),
    now: NOW,
  };
  edit(value);
  value.reads = {
    recent: async () => value.recent,
    readVersion: async () => value.previous,
    readModules: async () => value.modules,
  };
  return value;
}
