// Usage: public.mjs matrix | fetch VERSION...
// The public apps that `plan.json` names. `matrix` tells the workflow what to
// try, and `fetch` gets each app and compares it with its sum. Nothing here
// needs a key.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  mkdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE = 'https://tuturuuu.com/desktop/download/';
const ZIP = 'Tuturuuu-macos-arm64.zip';
const LIST = 'releases.json';
export const NAME = 'Tuturuuu.app';
export const plan = JSON.parse(
  readFileSync(new URL('./plan.json', import.meta.url), 'utf8')
);

const root = join(process.env.RUNNER_TEMP, 'public');
/** The zip and the list in one folder, as the website has them. */
export const folderOf = (version) => join(root, version);
export const appOf = (version) => join(root, `${version}-app`, NAME);

export function known(version) {
  assert.ok(Object.hasOwn(plan.versions, version ?? ''), 'Unknown version');
  return { version, ...plan.versions[version] };
}
/** Names the app, so that no result is taken for that of another one. */
export const nameOf = ({ version, build, sha256, source }) =>
  `public ${version} (${build}), zip ${sha256}, source ${source ?? 'not named in this app'}`;

const get = (url, file) =>
  execFileSync(
    'curl',
    [
      '-qfsS',
      '--proto',
      '=https',
      '--retry',
      '2',
      '--max-time',
      '300',
      '-o',
      file,
      url,
    ],
    { stdio: 'inherit' }
  );

async function fetchOne(version) {
  const { size, sha256 } = known(version);
  const folder = folderOf(version);
  mkdirSync(folder, { recursive: true });
  const zip = join(folder, ZIP);
  get(`${BASE}${version}/${ZIP}`, zip);
  assert.equal(statSync(zip).size, size, 'Another size');
  const hash = createHash('sha256');
  for await (const part of createReadStream(zip)) hash.update(part);
  assert.equal(hash.digest('hex'), sha256, 'Another file');
  get(`${BASE}native/${LIST}`, join(folder, LIST));
  execFileSync('/usr/bin/ditto', ['-x', '-k', zip, join(appOf(version), '..')]);
  console.log(`FETCHED ${nameOf(known(version))}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...versions] = process.argv.slice(2);
  assert.ok(['matrix', 'fetch'].includes(mode), 'Unknown word');
  if (mode === 'matrix') {
    for (const version of plan.compare) known(version);
    for (const { from, to, feed } of plan.update) {
      known(from);
      known(to);
      assert.ok(['website', 'this-mac'].includes(feed), 'Unknown feed');
    }
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `update=${JSON.stringify(plan.update)}\ncompare=${plan.compare.join(' ')}\n`
    );
  } else for (const version of versions) await fetchOne(version);
}
