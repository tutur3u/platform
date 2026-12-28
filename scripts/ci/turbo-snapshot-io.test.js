const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readSnapshotFile } = require('./turbo-snapshot');
const { download } = require('./turbo-snapshot-artifact');

function directory(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshot-io-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('snapshot reads reject links, directories and oversized data and retain the opened file', (t) => {
  const root = directory(t);
  const file = path.join(root, 'file');
  fs.writeFileSync(file, 'old');
  fs.symlinkSync(file, file + '.link');
  assert.throws(() => readSnapshotFile(file + '.link', 3));
  assert.throws(() => readSnapshotFile(root, 3));
  assert.throws(() => readSnapshotFile(file, 2));
  const stat = fs.fstatSync;
  t.mock.method(
    fs,
    'fstatSync',
    (fd) => {
      const result = stat(fd);
      fs.renameSync(file, file + '.old');
      fs.writeFileSync(file, 'new');
      return result;
    },
    { times: 1 }
  );
  assert.equal(readSnapshotFile(file, 3).toString(), 'old');
});

test('an extra zip member prevents a baseline install', async (t) => {
  const root = directory(t);
  for (const name of ['snapshot.json', 'other'])
    fs.writeFileSync(path.join(root, name), '{}');
  const zip = execFileSync('zip', ['-q', '-', 'snapshot.json', 'other'], {
    cwd: root,
  });
  const dir = path.join(root, 'baseline');
  const send = async (url) =>
    url.endsWith('/zip')
      ? new Response(zip)
      : Response.json({
          artifacts: [
            {
              id: 1,
              size_in_bytes: zip.length,
              workflow_run: {
                head_branch: 'main',
                head_repository_id: 1,
                repository_id: 1,
              },
            },
          ],
        });
  await assert.rejects(
    download(
      {
        GH_TOKEN: 'fixture',
        SNAPSHOT_PUBLIC_KEY: 'fixture',
        SNAPSHOT_FAMILY: 'type-check',
        RUNNER_TEMP: root,
      },
      dir,
      send
    ),
    /Invalid snapshot archive/
  );
  assert.equal(fs.existsSync(dir), false);
});

test('an oversized zip stops at the stream limit before extraction', async () => {
  const { readBounded } = require('./turbo-snapshot-artifact');
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(3));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(readBounded(new Response(body), 5), /too large/);
  assert.ok(cancelled);
  assert.equal(
    (await readBounded(new Response('12345'), 5)).toString(),
    '12345'
  );
});
