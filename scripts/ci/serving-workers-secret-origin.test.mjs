import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, LIVE, SERVING, SHA } from './serving-workers.fixture.mjs';
import { publish, SERVING_WORKERS } from './serving-workers.mjs';
import {
  isOriginRelease,
  originListingRoute,
  originMessage,
  RELEASE_TRIGGERS,
} from './serving-workers-secret-origin.mjs';

// Synthetic ids and names only.
const OTHER_SHA = 'c'.repeat(40);
const id = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const TRIGGER = 'workers/triggered_by';
const MESSAGE = 'workers/message';
const LOG =
  /^Secret-write origin (?:admitted: .+|not admitted: secret-baseline-[a-z-]+)$/u;

const version = (number, annotations, bindings, etag = 'e1') => ({
  id: id(number),
  number,
  metadata: {},
  annotations,
  resources: {
    bindings,
    script: { etag, handlers: ['fetch'] },
    script_runtime: { compatibility_date: '2026-01-01' },
  },
});
const base = [
  { name: 'ASSETS', type: 'assets' },
  { name: 'SUPABASE_SECRET_KEY', type: 'secret_text' },
];
const secret = { [TRIGGER]: 'secret' };
const upload = (message = `contacts ${LIVE}`, trigger = 'version_upload') => ({
  [TRIGGER]: trigger,
  [MESSAGE]: message,
});
const added = (...names) => [
  ...base,
  ...names.map((name) => ({ name, type: 'secret_text' })),
];

/** A Contacts-like chain: upload v9, then secret writes v10 and v11. */
function chain(edit = (versions) => versions) {
  return edit([
    version(9, upload(), base),
    version(10, secret, added('APP_COORDINATION_TOKEN_SIGNER')),
    version(
      11,
      secret,
      added('APP_COORDINATION_TOKEN_SIGNER', 'TUTURUUU_APP_COORDINATION_SECRET')
    ),
  ]);
}

async function run(versions, options = {}) {
  const { app, live, head } = { app: 'contacts', live: LIVE, ...options };
  const byId = new Map(versions.map((v) => [v.id, v]));
  const reads = [];
  const logs = [];
  const newest = [...versions].sort((a, b) => b.number - a.number);
  const message = await originMessage({
    version: head ?? newest[0].id,
    app,
    live,
    readVersion: async (vid) => {
      reads.push(vid);
      if (!byId.has(vid)) throw new Error(`no version ${vid}`);
      return structuredClone(byId.get(vid));
    },
    readListing: async () => {
      reads.push('listing');
      return {
        items: newest.map(({ id: vid, number }) => ({ id: vid, number })),
      };
    },
    log: (line) => logs.push(line),
  });
  for (const line of logs) assert.match(line, LOG);
  assert.ok(!logs.join('\n').includes(LIVE));
  return { message, reads, logs };
}

test('a secret-write head proves the origin through its pipeline release', async () => {
  for (const trigger of RELEASE_TRIGGERS) {
    const { message, reads, logs } = await run(
      chain(([, ...rest]) => [
        version(9, upload(`contacts ${LIVE}`, trigger), base),
        ...rest,
      ])
    );
    assert.equal(message, `contacts ${LIVE}`);
    // Each version read once, the listing once.
    assert.deepEqual(reads.sort(), [id(10), id(11), id(9), 'listing'].sort());
    assert.equal(logs.length, 1);
  }
});

test('the secret of the browser check may be added on the way to the release', async () => {
  const { message } = await run([
    version(9, upload(), base),
    version(10, secret, added('TURNSTILE_SECRET_KEY')),
  ]);
  assert.equal(message, `contacts ${LIVE}`);
  const removed = await run([
    version(9, upload(), added('TURNSTILE_SECRET_KEY')),
    version(10, secret, base),
  ]);
  assert.equal(removed.message, null);
  assert.deepEqual(removed.logs, [
    'Secret-write origin not admitted: secret-baseline-secret-name',
  ]);
});

test('a head that is not a secret write is answered from one read, unchanged', async () => {
  for (const annotations of [
    upload(`contacts ${OTHER_SHA}`),
    { [MESSAGE]: 'anything at all' },
    { ...secret, [MESSAGE]: `contacts ${LIVE}` },
  ]) {
    const { message, reads, logs } = await run([version(9, annotations, base)]);
    assert.equal(message, annotations[MESSAGE]);
    assert.deepEqual(reads, [id(9)]);
    assert.deepEqual(logs, []);
  }
  const { message } = await run([version(9, {}, base)]);
  assert.equal(message, null);
});

test('an unknown release trigger refuses', async () => {
  for (const trigger of [undefined, 'deployment', 'rollback', 'Upload', '']) {
    const annotations = upload(`contacts ${LIVE}`, trigger);
    if (trigger === undefined) delete annotations[TRIGGER];
    const { message, logs } = await run(
      chain(([, ...rest]) => [version(9, annotations, base), ...rest])
    );
    assert.equal(message, null, String(trigger));
    assert.deepEqual(logs, [
      'Secret-write origin not admitted: secret-baseline-release',
    ]);
  }
});

test('a release message of any other shape refuses', async () => {
  for (const shape of [
    `contacts ${LIVE} extra`,
    `contacts  ${LIVE}`,
    ` contacts ${LIVE}`,
    `contacts ${LIVE}\n`,
    `contacts\t${LIVE}`,
    `${LIVE} contacts`,
    LIVE,
    `learn ${LIVE}`,
    `Contacts ${LIVE}`,
    `contacts ${OTHER_SHA}`,
    `contacts ${LIVE.slice(0, 12)}`,
    null,
  ]) {
    const annotations = upload(shape);
    const { message, logs } = await run(
      chain(([, ...rest]) => [version(9, annotations, base), ...rest])
    );
    assert.equal(message, null, String(shape));
    assert.deepEqual(logs, [
      'Secret-write origin not admitted: secret-baseline-release',
    ]);
  }
  for (const [app, live] of [
    ['contacts', null],
    ['contacts', LIVE.toUpperCase()],
    ['', LIVE],
    ['contacts x', LIVE],
    [undefined, LIVE],
  ]) {
    const { message } = await run(chain(), { app, live });
    assert.equal(message, null);
  }
  // A release whose message matches a malformed app or live build refuses.
  for (const [app, live] of [
    ['contacts x', LIVE],
    ['Contacts', LIVE],
    ['contacts', 'main'],
    ['contacts', LIVE.slice(1)],
  ]) {
    const release = version(9, upload(`${app} ${live}`), base);
    assert.equal(isOriginRelease(release, app, live), false, `${app} ${live}`);
  }
  assert.equal(isOriginRelease(chain()[0], 'contacts', LIVE), true);
  assert.equal(isOriginRelease(chain()[1], 'contacts', LIVE), false);
});

test('the E235 terms refuse every other chain', async () => {
  const cases = {
    'lower link etag': [
      'script',
      ([, ...rest]) => [version(9, upload(), base, 'e0'), ...rest],
    ],
    'upper link etag': [
      'script',
      ([v9, v10, v11]) => [
        v9,
        v10,
        {
          ...v11,
          resources: {
            ...v11.resources,
            script: { etag: 'e2', handlers: ['fetch'] },
          },
        },
      ],
    ],
    runtime: [
      'runtime',
      ([v9, v10, v11]) => [
        v9,
        {
          ...v10,
          resources: {
            ...v10.resources,
            script_runtime: { compatibility_date: '2026-02-01' },
          },
        },
        v11,
      ],
    ],
    'unlisted secret name': [
      'secret-name',
      ([v9, v10, v11]) => [
        v9,
        v10,
        version(11, secret, [
          ...v10.resources.bindings,
          { name: 'OTHER_SECRET', type: 'secret_text' },
        ]),
      ],
    ],
    'listed name as plain_text': [
      'secret-type',
      ([v9, v10, v11]) => [
        v9,
        v10,
        version(11, secret, [
          ...v10.resources.bindings,
          { name: 'SUPABASE_SERVICE_KEY', type: 'plain_text' },
        ]),
      ],
    ],
    'plain_text binding': [
      'bindings',
      ([v9, v10, v11]) => [
        v9,
        v10,
        version(11, secret, [
          ...v10.resources.bindings,
          { name: 'FLAG', type: 'plain_text', text: 'x' },
        ]),
      ],
    ],
    'route binding change': [
      'bindings',
      ([v9, v10, v11]) => [
        v9,
        v10,
        version(
          11,
          secret,
          v10.resources.bindings.map((b) =>
            b.name === 'ASSETS' ? { ...b, type: 'service' } : b
          )
        ),
      ],
    ],
    'extra annotation on a lower secret write': [
      'release',
      ([v9, v10, v11]) => [
        v9,
        { ...v10, annotations: { ...secret, [MESSAGE]: `contacts ${LIVE}` } },
        v11,
      ],
    ],
    'gap in the chain': [
      'contiguous',
      ([v9, v10, v11]) => [v9, v10, { ...v11, id: id(12), number: 12 }],
    ],
  };
  for (const [name, [check, edit]] of Object.entries(cases)) {
    const { message, logs } = await run(chain(edit));
    assert.equal(message, null, name);
    assert.deepEqual(
      logs,
      [`Secret-write origin not admitted: secret-baseline-${check}`],
      name
    );
  }
});

test('the walk is capped at four secret writes', async () => {
  const writes = (count) => [
    version(1, upload(), base),
    ...Array.from({ length: count }, (_, i) => version(i + 2, secret, base)),
  ];
  assert.equal((await run(writes(4))).message, `contacts ${LIVE}`);
  const refused = await run(writes(5));
  assert.equal(refused.message, null);
  assert.deepEqual(refused.logs, [
    'Secret-write origin not admitted: secret-baseline-cap',
  ]);
});

test('a failed listing or link read refuses; a failed head read throws', async () => {
  const [v9, v10, v11] = chain();
  const lost = await run([v10, v11]);
  assert.equal(lost.message, null);
  await assert.rejects(run([v9, v10], { head: id(11) }), /no version/);
  const unread = await originMessage({
    version: v11.id,
    app: 'contacts',
    live: LIVE,
    readVersion: async () => v11,
    readListing: async () => {
      throw new Error('listing down');
    },
    log: () => {},
  });
  assert.equal(unread, null);
});

test('the listing route reads the walk bound', () => {
  assert.equal(originListingRoute('w'), 'w/versions?per_page=7');
});

/** The fixture Worker serving a secret write over its pipeline upload. */
function served(releaseAnnotations) {
  const { state, out, options } = harness();
  const v1 = { ...version(1, releaseAnnotations, base), id: id(1) };
  const head = {
    ...version(2, secret, added('APP_COORDINATION_TOKEN_SIGNER')),
    id: SERVING,
  };
  const reads = [];
  const fetchImpl = async (url, init) => {
    const json = (result) => Response.json({ success: true, result });
    if (url.endsWith('/versions?per_page=7')) {
      reads.push('listing');
      return json({
        items: [head, v1].map(({ id: vid, number }) => ({ id: vid, number })),
      });
    }
    for (const v of [head, v1])
      if (url.endsWith(`/versions/${v.id}`)) {
        reads.push(v.number);
        return json(v);
      }
    return options.fetchImpl(url, init);
  };
  const go = () =>
    publish('learn', SHA, out, {
      ...options,
      fetchImpl,
      requireMatchingOrigin: true,
      config: { ...SERVING_WORKERS.learn, probes: [''] },
    });
  return { state, go, reads };
}

test('the satellite check admits a secret-write head and keeps it as the restore target', async () => {
  const { go, reads } = served(upload(`learn ${LIVE}`));
  const receipt = await go();
  assert.equal(receipt.outcome, 'published');
  assert.equal(receipt.rollbackVersion, SERVING);
  assert.equal(receipt.preimage.servingVersion, SERVING);
  assert.equal(receipt.preimage.servingMessage, `learn ${LIVE}`);
  assert.deepEqual(reads.sort(), [1, 2, 'listing'].sort());
});

test('the satellite check still refuses a secret-write head without a release', async () => {
  for (const annotations of [
    upload(`learn ${LIVE}`, 'deployment'),
    upload(`contacts ${LIVE}`),
  ]) {
    const { state, go } = served(annotations);
    await assert.rejects(go(), /origin does not prove the active Worker/);
    assert.deepEqual(state.writes, []);
  }
});
