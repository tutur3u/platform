import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  digest,
  newer,
  POINTER,
  POINTER_FILES,
  RELEASE_FILES,
  readRelease,
} from './release-files.mjs';

const REPOSITORY = 'tutur3u/platform';
const run = promisify(execFile);
const github = async (...args) =>
  (
    await run(
      'gh',
      args[0] === 'api' ? args : [...args, '--repo', REPOSITORY],
      { maxBuffer: 1 << 24 }
    )
  ).stdout;

/** One release, draft or published, or null when there is none. */
async function find(gh, tag) {
  try {
    return JSON.parse(
      await gh(
        'release',
        'view',
        tag,
        '--json',
        'isDraft,targetCommitish,assets'
      )
    );
  } catch (error) {
    if (/release not found/iu.test(String(error.stderr))) return null;
    throw error;
  }
}

/** Every published version. A list of releases would mix in and cut off at other products. */
async function versions(gh) {
  const refs = await gh(
    'api',
    '--paginate',
    `repos/${REPOSITORY}/git/matching-refs/tags/lumen-v`,
    '--jq',
    '.[].ref'
  );
  return refs
    .split('\n')
    .map((ref) => /^refs\/tags\/lumen-v(\d+\.\d+\.\d+)$/u.exec(ref)?.[1])
    .filter(Boolean);
}

/** Refuses a published version that is not exactly these files from this commit. */
async function matches({ assets, targetCommitish }, tag, commit, directory) {
  const names = ['SHA256SUMS', ...RELEASE_FILES];
  const found = new Map(
    assets.map(({ name, state, digest: sum }) => [name, `${state} ${sum}`])
  );
  let same = targetCommitish === commit && found.size === names.length;
  for (const name of names)
    same &&=
      found.get(name) ===
      `uploaded sha256:${await digest(join(directory, name))}`;
  if (!same) throw new Error(`${tag} is already published with other files`);
}

/**
 * Publishes one verified version, then points lumen-latest at it. The version
 * stays a draft until every file is uploaded, and neither release ever becomes
 * the latest release of this repository. Running it again after an interrupted
 * upload finishes the same version.
 */
export async function publish(directory, commit, gh = github) {
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error('Pass the full commit');
  const version = await readRelease(directory);
  const tag = `lumen-v${version}`;
  for (const other of await versions(gh))
    if (newer(other, version))
      throw new Error(`Lumen ${other} is already published`);
  const existing = await find(gh, tag);
  if (existing?.isDraft)
    throw new Error(`Check and delete the unfinished draft of ${tag} first`);
  const pointer = await find(gh, POINTER);
  if (existing) await matches(existing, tag, commit, directory);
  else {
    await gh(
      'release',
      'create',
      tag,
      ...['SHA256SUMS', ...RELEASE_FILES].map((name) => join(directory, name)),
      '--target',
      commit,
      '--title',
      `Lumen ${version}`,
      '--notes',
      'Lumen for Mac, Windows and Linux. Get it from https://tuturuuu.com/download#lumen',
      '--latest=false',
      '--draft'
    );
    await gh('release', 'edit', tag, '--draft=false', '--latest=false');
  }
  if (!pointer)
    await gh(
      'release',
      'create',
      POINTER,
      '--target',
      commit,
      '--title',
      'Lumen: newest version',
      '--notes',
      'Names the newest Lumen version for installers and installed copies.',
      '--prerelease',
      '--latest=false'
    );
  for (const name of POINTER_FILES)
    await gh('release', 'upload', POINTER, join(directory, name), '--clobber');
  await gh(
    'release',
    'edit',
    POINTER,
    '--latest=false',
    '--notes',
    `Names the newest Lumen version for installers and installed copies. All files: https://github.com/${REPOSITORY}/releases/tag/${tag}`
  );
  return tag;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  console.log(`Published ${await publish(process.argv[2], process.argv[3])}`);
