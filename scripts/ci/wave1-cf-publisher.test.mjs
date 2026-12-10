import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmCfVersion } from './cf-publication-command.mjs';
import {
  cfPrebuiltArgs,
  parseCfVersionId,
} from './cf-build-output-publisher.mjs';

test('cfPrebuiltArgs version-only never provisions traffic', () => {
  const args = cfPrebuiltArgs({
    traffic: 'version-only',
    dryRun: false,
    sha: 'a'.repeat(40),
    digest: 'b'.repeat(64),
    workerName: 'tuturuuu-gateway',
  });
  assert.deepEqual(args, [
    'x',
    '--no-install',
    'cf',
    'workers',
    'versions',
    'create',
    '--prebuilt',
    '--worker',
    'tuturuuu-gateway',
    '--message',
    'a'.repeat(40),
    '--tag',
    'b'.repeat(64),
  ]);
});

test('cfPrebuiltArgs activate dry-run matches production qualification', () => {
  const args = cfPrebuiltArgs({
    traffic: 'activate',
    dryRun: true,
    sha: 'a'.repeat(40),
    digest: 'c',
    workerName: 'w',
  });
  assert.ok(args.includes('deploy'));
  assert.ok(args.includes('--dry-run'));
  assert.ok(args.includes('--no-provision'));
  assert.equal(args.includes('versions'), false);
});

test('parseCfVersionId reads cf stdout', () => {
  assert.equal(
    parseCfVersionId('Worker Version ID: 22222222-2222-2222-2222-222222222222'),
    '22222222-2222-2222-2222-222222222222'
  );
});

test('accepts only one unbroken native version receipt', () => {
  const first = '22222222-2222-4222-8222-222222222222';
  const second = '33333333-3333-4333-8333-333333333333';
  const frame = (id) => `│  \u001b[1mWorker Version ID:\u001b[0m ${id}\n`;
  assert.equal(parseCfVersionId('', frame(first)), first);
  const inputCases = {
    conflicting: frame(first) + frame(second),
    duplicated: frame(first) + frame(first),
    absent: '│  Upload complete\n',
    escaped: frame(first.slice(0, 8) + '\u001b[31m' + first.slice(8)),
    controlled: `│  Message: "Worker Version ID: ${first}"\n│  Uploaded worker-${first}\n`,
    controlCharacter: frame(first.slice(0, 8) + '\u0000' + first.slice(8)),
  };
  for (const [caseName, diagnostics] of Object.entries(inputCases))
    assert.equal(parseCfVersionId('', diagnostics), undefined, caseName);
  assert.equal(
    parseCfVersionId(`Version ID: ${first}`, frame(first)),
    undefined,
    'one receipt on each stream is still a duplicate'
  );
});

test('plain and JSON receipts are unique across both output streams', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const other = '33333333-3333-4333-8333-333333333333';
  const plain = `Worker Version ID: ${id}`;
  const json = `{"result":{"id":"${id}"}}`;
  assert.equal(parseCfVersionId('', plain), id);
  assert.equal(parseCfVersionId('', json), id);
  assert.equal(parseCfVersionId(plain, plain), undefined);
  assert.equal(parseCfVersionId(json, plain), undefined);
  assert.equal(
    parseCfVersionId('', `${plain}\nVersion ID: ${other}`),
    undefined
  );
  for (const duplicate of [id, other]) {
    for (const repeated of [
      `{"id":"${id}","id":"${duplicate}"}`,
      `{"result":{"id":"${id}","i\\u0064":"${duplicate}"}}`,
      `{"result":{"version_id":"${id}"},"result":{"version_id":"${duplicate}"}}`,
    ]) {
      assert.equal(parseCfVersionId(repeated), undefined);
      assert.equal(parseCfVersionId(plain, repeated), undefined);
    }
    const ambiguous = `{"id":"${duplicate}"}\n${plain}`;
    assert.equal(parseCfVersionId(ambiguous), undefined);
  }
});

test('a receipt must agree with the named Worker version list', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  assert.equal(
    confirmCfVersion(id, () => JSON.stringify([{ id }])),
    id
  );
  assert.throws(
    () => confirmCfVersion(id, () => JSON.stringify([{ id }, { id }])),
    /duplicate Worker versions/
  );
  assert.throws(
    () => confirmCfVersion(id, () => JSON.stringify({ id })),
    /no Worker versions list/
  );
  const other = '33333333-3333-4333-8333-333333333333';
  let reads = 0;
  assert.throws(
    () =>
      confirmCfVersion(id, () => {
        reads++;
        return JSON.stringify({ items: [{ id: other }] });
      }),
    /did not list the reported version/
  );
  assert.equal(reads, 3);
});
