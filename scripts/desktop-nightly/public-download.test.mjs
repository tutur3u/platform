import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fetchPublic } from './public-download.mjs';
import { CHECKSUMS, checksums, RELEASE_FILES } from './release-files.mjs';

const BASE = 'https://tuturuuu.com/desktop/download/';
const VERSION = '0.2.0';
const NAMES = {
  image: 'Tuturuuu-macos-arm64.dmg',
  zip: 'Tuturuuu-macos-arm64.zip',
};
const BYTES = { image: 'invented image', zip: 'invented zip' };
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const SUMS = { image: sha256(BYTES.image), zip: sha256(BYTES.zip) };

/** The public address in memory. `change` edits its answers. */
function address(change = () => {}) {
  const latest = {
    version: VERSION,
    name: 'Tuturuuu',
    app: 'com.tuturuuu.desktop',
    files: Object.fromEntries(
      Object.entries(NAMES).map(([kind, name]) => [
        kind,
        { name, size: BYTES[kind].length, sha256: SUMS[kind] },
      ])
    ),
  };
  const feed = {
    currentRelease: VERSION,
    releases: [
      {
        version: VERSION,
        updateTo: {
          version: VERSION,
          url: `${BASE}${VERSION}/${NAMES.zip}`,
          sha256: SUMS.zip,
        },
      },
    ],
  };
  const files = {};
  for (const [kind, name] of Object.entries(NAMES))
    for (const at of [VERSION, 'latest']) files[`${at}/${name}`] = BYTES[kind];
  change({ latest, feed, files });
  files['latest/releases.json'] = JSON.stringify(feed);
  files['latest.json'] = JSON.stringify(latest);
  return async (url, { redirect }) => {
    assert.equal(redirect, 'error');
    const body = files[url.slice(BASE.length)];
    return new Response(body ?? null, {
      status: body === undefined ? 404 : 200,
    });
  };
}

async function fetched(t, change, stage = 'latest') {
  const parent = await mkdtemp(join(tmpdir(), 'public-download-'));
  t.after(() => rm(parent, { recursive: true }));
  const folder = join(parent, 'release');
  await fetchPublic(
    { stage, version: VERSION, sums: SUMS, folder },
    address(change)
  );
  return folder;
}

test('the public files become a release folder that can be verified', async (t) => {
  const folder = await fetched(t);
  assert.deepEqual(
    (await readdir(folder)).sort(),
    [...RELEASE_FILES, CHECKSUMS].sort()
  );
  assert.equal(
    await readFile(join(folder, CHECKSUMS), 'utf8'),
    await checksums(folder)
  );
});

test('before everybody is offered it, the version itself is enough', async (t) => {
  const early = ({ latest, files }) => {
    latest.version = null;
    for (const name of Object.values(NAMES)) delete files[`latest/${name}`];
  };
  const folder = await fetched(t, early, 'feed');
  assert.deepEqual(
    (await readdir(folder)).sort(),
    [...RELEASE_FILES, CHECKSUMS].sort()
  );
  await assert.rejects(fetched(t, early), /another version, or none/u);
  await assert.rejects(
    fetched(t, () => {}, 'feed'),
    /already/u
  );
  await assert.rejects(
    fetched(t, () => {}, 'before'),
    /feed or latest/u
  );
});

test('anything but the allowed files is refused', async (t) => {
  const refused = (change, reason) =>
    assert.rejects(fetched(t, change), reason);
  await refused(({ latest }) => {
    latest.version = null;
  }, /another version, or none/u);
  await refused(({ latest }) => {
    latest.app = 'com.tuturuuu.desktop.nightly';
  }, /another app/u);
  await refused(({ latest }) => {
    latest.files.zip.sha256 = 'a'.repeat(64);
  }, /another zip/u);
  await refused(({ latest }) => {
    latest.files.image.size += 1;
  }, /is another file/u);
  await refused(({ feed }) => {
    feed.currentRelease = '0.1.9';
  }, /list of updates/u);
  await refused(({ feed }) => {
    feed.releases[0].updateTo.url = 'https://example.com/app.zip';
  }, /list of updates/u);
  await refused(({ feed }) => {
    feed.releases[0].updateTo.sha256 = 'a'.repeat(64);
  }, /list of updates/u);
  for (const at of [VERSION, 'latest']) {
    await refused(({ files }) => {
      files[`${at}/${NAMES.zip}`] = 'invented ZIP';
    }, /is another file/u);
    await refused(({ files }) => {
      delete files[`${at}/${NAMES.image}`];
    }, /answers 404/u);
  }
});

test('the check on a hosted Mac has no credentials and runs from main', async () => {
  const check = await readFile(
    new URL(
      '../../.github/workflows/desktop-public-check.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const on = check.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  assert.match(check, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(check.match(/permissions:/gu).length, 1);
  assert.doesNotMatch(check, /secrets\.|vars\.|environment:|github\.token/u);
  assert.match(check, /^ {4}if: .*github\.ref == 'refs\/heads\/main'$/mu);
  // What a person types never becomes a part of a command.
  for (const [, command] of check.matchAll(/^ +run: (.+)$/gmu))
    assert.doesNotMatch(command, /\$\{\{/u);
  for (const [, reference] of check.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});
