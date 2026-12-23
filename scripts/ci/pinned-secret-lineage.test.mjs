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
import { lineageProblem, PINNED_LINEAGES } from './pinned-secret-lineage.mjs';
import { ACK_EXPIRY_MS } from './satellite-upload-gate-drive-ack.mjs';

const made = { versionId: id(16), copyId: id(14), originalId: id(11) };
/** The original is a secret write on the upload, or the upload itself. */
const records = [
  { ...made, uploadId: id(10) },
  { ...made, originalId: id(10), uploadId: id(10) },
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
  for (const { until, ...ids } of Object.values(PINNED_LINEAGES)) {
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
