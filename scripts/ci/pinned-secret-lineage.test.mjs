import assert from 'node:assert/strict';
import test from 'node:test';
import {
  find,
  history,
  id,
  SECRET,
  secretText,
  UPLOAD,
  version,
} from './pinned-secret-lineage.fixture.mjs';
import {
  lineageProblem,
  PINNED_LINEAGES,
  pinnedUpload,
} from './pinned-secret-lineage.mjs';
import { ACK_EXPIRY_MS } from './satellite-upload-gate-drive-ack.mjs';
import { harness, SERVING, SHA } from './serving-workers.fixture.mjs';
import { publish, SERVING_WORKERS } from './serving-workers.mjs';

const made = { versionId: id(16), copyId: id(14), originalId: id(11) };
/**
 * The original is a secret write on the upload, or the upload itself, with one
 * code mark for both versions or with a recorded pair of marks.
 */
const codeMarks = { copy: 'mark-copy', original: 'mark-original' };
const records = [
  { ...made, uploadId: id(10) },
  { ...made, originalId: id(10), uploadId: id(10) },
  { ...made, uploadId: id(10), codeMarks },
  { ...made, originalId: id(10), uploadId: id(10), codeMarks },
];

async function check(lineage, versions, options = {}) {
  const reads = [];
  const problem = await lineageProblem({
    lineage,
    items: versions.map(({ id: versionId, number }) => ({
      id: versionId,
      number,
    })),
    readVersion: async (versionId) => {
      reads.push(versionId);
      const found = find(versions, versionId);
      if (!found) throw new Error('no such version');
      return structuredClone(found);
    },
    ...options,
  });
  assert.equal(new Set(reads).size, reads.length, 'each version is read once');
  return { problem, reads };
}

test('a recorded history is proven without reading the versions beside it', async () => {
  for (const lineage of records) {
    const { problem, reads } = await check(lineage, history(lineage));
    assert.equal(problem, undefined);
    assert.ok(!reads.includes(id(13)) && !reads.includes(id(12)));
  }
});

test('every record names its versions in full and ends with the year', () => {
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
  for (const { until, codeMarks: _marks, ...ids } of Object.values(
    PINNED_LINEAGES
  )) {
    assert.equal(until, ACK_EXPIRY_MS);
    assert.deepEqual(Object.keys(ids).sort(), [
      'copyId',
      'deploymentId',
      'originalId',
      'uploadId',
      'versionId',
    ]);
    for (const value of Object.values(ids)) assert.match(value, uuid);
  }
});

test('only one record names a pair of code marks, in full', () => {
  const pairs = Object.entries(PINNED_LINEAGES).filter(
    ([, { codeMarks: marks }]) => marks !== undefined
  );
  assert.deepEqual(
    pairs.map(([worker]) => worker),
    ['tuturuuu-workspace']
  );
  const [[, { codeMarks: marks }]] = pairs;
  assert.deepEqual(Object.keys(marks).sort(), ['copy', 'original']);
  assert.notEqual(marks.copy, marks.original);
  for (const mark of Object.values(marks))
    assert.match(mark, /^[0-9a-f]{64}$/u);
  assert.ok(Object.isFrozen(marks));
});

test('a recorded pair of code marks accepts that pair alone', async () => {
  const lineages = records.filter((lineage) => lineage.codeMarks);
  assert.equal(lineages.length, 2);
  // The code mark of each side: the copy with the secret writes on it, and the
  // original with the upload under it.
  const cases = {
    'a changed module in the copy': ['mark-other', 'mark-original'],
    'a changed module in the original': ['mark-copy', 'mark-other'],
    'the pair the other way round': ['mark-original', 'mark-copy'],
    'the mark of the copy on both': ['mark-copy', 'mark-copy'],
    'the mark of the original on both': ['mark-original', 'mark-original'],
    'one unknown mark on both': ['mark-other', 'mark-other'],
  };
  for (const lineage of lineages) {
    assert.equal((await check(lineage, history(lineage))).problem, undefined);
    for (const [name, [copy, original]] of Object.entries(cases)) {
      const versions = history({ ...lineage, codeMarks: { copy, original } });
      const { problem } = await check(lineage, versions);
      assert.equal(problem, 'pinned-copy-script', name);
    }
    // The record must name both marks; without them they must be equal.
    for (const marks of [
      undefined,
      {},
      { copy: codeMarks.copy },
      { original: codeMarks.original },
    ]) {
      const { problem } = await check(
        { ...lineage, codeMarks: marks },
        history(lineage)
      );
      assert.equal(problem, 'pinned-copy-script');
    }
  }
});

test('a recorded pair of code marks excuses no missing mark', async () => {
  const lineage = records.at(-1);
  for (const versionId of [lineage.copyId, lineage.originalId])
    for (const etag of [undefined, null, '']) {
      const versions = history(lineage);
      find(versions, versionId).resources.script.etag = etag;
      const { problem } = await check(lineage, versions);
      assert.match(problem ?? 'accepted', /-script$/u);
    }
});

test('a recorded pair of code marks excuses no other original', async () => {
  const lineage = records.at(-1);
  // Everything else about the other original is the same.
  const versions = history(lineage);
  const other = structuredClone(find(versions, lineage.originalId));
  Object.assign(other, { id: id(9), number: 9 });
  versions.push(other);
  const named = { ...lineage, originalId: id(9), uploadId: id(9) };
  assert.equal((await check(named, versions)).problem, undefined);
  other.resources.script.etag = 'mark-other';
  assert.equal((await check(named, versions)).problem, 'pinned-copy-script');
});

test('a recorded pair of code marks does not reach the secret writes', async () => {
  const lineage = records.at(-1);
  for (const versionId of [lineage.versionId, id(15)]) {
    const versions = history(lineage);
    find(versions, versionId).resources.script.etag = codeMarks.original;
    const { problem } = await check(lineage, versions);
    assert.equal(problem, 'secret-baseline-script');
  }
});

test('a copy that differs from its original is refused', async () => {
  const edits = {
    'other code': ['script', ({ script }) => (script.etag = 'e2')],
    'another handler': [
      'script',
      ({ script }) => script.handlers.push('scheduled'),
    ],
    'no code mark': ['script', ({ script }) => delete script.etag],
    'another date': [
      'runtime',
      ({ script_runtime: runtime }) =>
        (runtime.compatibility_date = '2026-02-02'),
    ],
    'another file rule than the default': [
      'runtime',
      ({ script_runtime: { assets } }) => (assets.html_handling = 'none'),
    ],
    'another file setting': [
      'runtime',
      ({ script_runtime: { assets } }) => (assets.not_found_handling = '404'),
    ],
    'no file settings': [
      'runtime',
      ({ script_runtime: runtime }) => delete runtime.assets,
    ],
    'a variable with another value': [
      'bindings',
      ({ bindings }) =>
        (bindings.find(({ name }) => name === 'SITE').text = 'y'),
    ],
    'one more secret': [
      'bindings',
      ({ bindings }) => bindings.push(secretText('SUPABASE_SECRET_KEY')),
    ],
    'a name twice': [
      'bindings',
      ({ bindings }) => bindings.push({ ...bindings[0] }),
    ],
    'a part nobody knows': ['shape', (resources) => (resources.extra = 1)],
  };
  for (const lineage of records)
    for (const [name, [reason, edit]] of Object.entries(edits)) {
      const versions = history(lineage);
      // The secret writes above carry the change, so only the copy is wrong.
      for (const versionId of [lineage.versionId, id(15), lineage.copyId])
        edit(find(versions, versionId).resources);
      const { problem } = await check(lineage, versions);
      if (/no code mark|name twice|nobody/u.test(name))
        assert.match(problem, /^(?:pinned-copy|secret-baseline)-/u, name);
      else assert.equal(problem, `pinned-copy-${reason}`, name);
    }
});

test('the stated default is accepted in one direction only', async () => {
  for (const lineage of records) {
    const versions = history(lineage);
    const original = find(versions, lineage.originalId).resources;
    const copy = find(versions, lineage.copyId).resources;
    const both = { ...original.script_runtime.assets };
    for (const versionId of [lineage.originalId, lineage.uploadId])
      find(versions, versionId).resources.script_runtime.assets = {
        ...copy.script_runtime.assets,
      };
    for (const versionId of [lineage.versionId, id(15), lineage.copyId])
      find(versions, versionId).resources.script_runtime.assets = { ...both };
    const { problem } = await check(lineage, versions);
    assert.equal(problem, 'pinned-copy-runtime');
  }
});

test('a default stated on both sides is no difference', async () => {
  for (const lineage of records) {
    const versions = history(lineage);
    const { assets } = find(versions, lineage.copyId).resources.script_runtime;
    for (const versionId of [lineage.originalId, lineage.uploadId])
      find(versions, versionId).resources.script_runtime.assets = assets;
    assert.equal((await check(lineage, versions)).problem, undefined);
  }
});

test('a part nobody knows in the original is refused', async () => {
  const [, lineage] = records;
  for (const edit of [
    (original) => (original.resources.extra = 1),
    (original) => (original.extra = 1),
  ]) {
    const versions = history(lineage);
    edit(find(versions, lineage.originalId));
    const { problem } = await check(lineage, versions);
    assert.equal(problem, 'pinned-copy-shape');
  }
});

test('anything but listed secrets between the named versions is refused', async () => {
  const [lineage] = records;
  const edits = {
    'an upload above the copy': (versions) => {
      find(versions, id(15)).annotations = UPLOAD;
    },
    'an unlisted secret above the copy': (versions) => {
      find(versions, lineage.versionId).resources.bindings.push(
        secretText('OTHER_SECRET')
      );
    },
    'other code above the copy': (versions) => {
      find(versions, lineage.versionId).resources.script.etag = 'e2';
    },
    'the original is no secret write': (versions) => {
      find(versions, lineage.originalId).annotations = UPLOAD;
    },
    'other code at the upload': (versions) => {
      find(versions, lineage.uploadId).resources.script.etag = 'e2';
    },
    'a changed variable since the upload': (versions) => {
      const { bindings } = find(versions, lineage.uploadId).resources;
      bindings.find(({ name }) => name === 'SITE').text = 'y';
    },
    'the copy is a secret write': (versions) => {
      find(versions, lineage.copyId).annotations = SECRET;
    },
    'a missing version': (versions) => versions.splice(1, 1),
  };
  for (const [name, edit] of Object.entries(edits)) {
    const versions = history(lineage);
    edit(versions);
    const { problem } = await check(lineage, versions);
    assert.match(problem ?? 'accepted', /^secret-baseline-/u, name);
  }
});

test('a serving version the list does not hold is refused', async () => {
  const [lineage] = records;
  const versions = history(lineage);
  const items = versions
    .slice(1)
    .map(({ id: versionId, number }) => ({ id: versionId, number }));
  const { problem } = await check(lineage, versions, { items });
  assert.equal(problem, 'secret-baseline-listing');
});

test('another version in place of a named one is refused', async () => {
  for (const lineage of records)
    for (const key of ['versionId', 'copyId', 'originalId', 'uploadId']) {
      const { problem } = await check(
        { ...lineage, [key]: id(99) },
        history(lineage)
      );
      assert.notEqual(problem, undefined, key);
    }
});

test('five secret writes, a failed read and an odd answer are refused', async () => {
  const [lineage] = records;
  const long = history(lineage);
  const [head] = long;
  for (const number of [17, 18, 19])
    long.unshift({ ...structuredClone(head), number, id: id(number) });
  const over = { ...lineage, versionId: id(19) };
  assert.equal((await check(over, long)).problem, 'secret-baseline-cap');
  for (const versionId of [
    ...[lineage.versionId, lineage.copyId],
    ...[lineage.originalId, lineage.uploadId],
  ])
    for (const answer of [undefined, null, {}, version(1, id(1), {}, [])]) {
      const versions = history(lineage);
      const { problem } = await check(lineage, versions, {
        readVersion: async (asked) => {
          if (asked !== versionId) return find(versions, asked);
          if (answer === undefined) throw new Error('down');
          return answer;
        },
      });
      assert.equal(typeof problem, 'string');
    }
});

const until = 1000;
const [, onUpload] = records;
const pin = (lineage = { ...onUpload, until }, overrides = {}) => ({
  versionId: lineage.uploadId,
  reason: 'hand upload whose build-info answers from another app',
  lineage,
  ...overrides,
});

async function pinned(baseline, versions = history(onUpload), options = {}) {
  const logs = [];
  let reads = 0;
  const answer = await pinnedUpload({
    version: onUpload.versionId,
    baseline,
    readVersion: async (versionId) => {
      reads += 1;
      return find(versions, versionId);
    },
    readListing: async () => ({ items: versions }),
    now: () => until - 1,
    log: (line) => logs.push(line),
    ...options,
  });
  return { answer, logs, reads };
}

test('a pin reaches its upload only through its own proven history', async () => {
  assert.deepEqual(await pinned(pin()), {
    answer: onUpload.uploadId,
    logs: ['Pinned upload proven'],
    reads: 4,
  });
  const other = { ...onUpload, until, versionId: id(15) };
  for (const [name, baseline, options] of [
    ['no pin', undefined],
    ['no history', pin(undefined, { lineage: undefined })],
    ['the history of another serving version', pin(other)],
    ['a history of another upload', pin(undefined, { versionId: id(12) })],
    ['no end', pin(onUpload)],
    ['ended', pin(), { now: () => until }],
  ])
    assert.deepEqual(
      await pinned(baseline, undefined, options),
      { answer: onUpload.versionId, logs: [], reads: 0 },
      name
    );
});

test('a history that is not proven leaves the serving version', async () => {
  const changed = history(onUpload);
  find(changed, onUpload.uploadId).resources.script.etag = 'e2';
  const down = async () => {
    throw new Error('down');
  };
  for (const [versions, options, problem] of [
    [changed, {}, 'pinned-copy-script'],
    [undefined, { readVersion: down }, 'pinned-lineage-refused'],
    [undefined, { readListing: down }, 'secret-baseline-listing'],
    [undefined, { readListing: async () => ({}) }, 'secret-baseline-listing'],
  ])
    assert.deepEqual(
      await pinned(pin(), versions, options).then(({ answer, logs }) => ({
        answer,
        logs,
      })),
      {
        answer: onUpload.versionId,
        logs: [`Pinned upload not proven: ${problem}`],
      }
    );
});

/** The publisher, with the fixture Worker serving a recorded history. */
function served(baseline, lineage) {
  const { state, out, options } = harness();
  const versions = history(lineage);
  const fetchImpl = async (url, init) => {
    const json = (result) => Response.json({ success: true, result });
    if (url.endsWith('/versions?per_page=7'))
      return json({
        items: versions.map(({ id: versionId, number }) => ({
          id: versionId,
          number,
        })),
      });
    const found = versions.find((entry) =>
      url.endsWith(`/versions/${entry.id}`)
    );
    return found ? json(found) : options.fetchImpl(url, init);
  };
  const go = () =>
    publish('learn', SHA, out, {
      ...options,
      fetchImpl,
      requireMatchingOrigin: true,
      config: {
        ...SERVING_WORKERS.learn,
        probes: [''],
        handUploadedBaseline: baseline,
      },
    });
  return { state, go };
}

test('the publisher replaces a pinned upload with a recorded history once', async () => {
  const lineage = { ...onUpload, versionId: SERVING, until: Infinity };
  const { state, go } = served(pin(lineage), lineage);
  const receipt = await go();
  assert.equal(receipt.outcome, 'published');
  // The version that served stays the restore target.
  assert.equal(receipt.rollbackVersion, SERVING);
  const accepted = receipt.steps.find(
    ({ step }) => step === 'hand-uploaded-baseline-accepted'
  );
  assert.equal(accepted.servingVersion, SERVING);
  assert.equal(accepted.versionId, lineage.uploadId);
  const writes = state.writes.length;
  // The record does not name the new version.
  await assert.rejects(go(), /origin does not prove the active Worker/);
  assert.equal(state.writes.length, writes);
});

test('the publisher writes nothing without a valid pin and history', async () => {
  const lineage = { ...onUpload, versionId: SERVING, until: Infinity };
  for (const baseline of [
    pin({ ...lineage, until: 0 }),
    pin({ ...lineage, copyId: id(13) }),
    pin(lineage, { lineage: undefined }),
    pin(lineage, { reason: ' ' }),
    pin(lineage, { commit: 'c'.repeat(40) }),
  ]) {
    const { state, go } = served(baseline, lineage);
    await assert.rejects(go(), /origin does not prove the active Worker/);
    assert.deepEqual(state.writes, []);
  }
});
