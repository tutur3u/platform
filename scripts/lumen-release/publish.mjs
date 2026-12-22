import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  newer,
  POINTER,
  POINTER_FILES,
  RELEASE_FILES,
  readRelease,
} from './release-files.mjs';

const REPOSITORY = 'tutur3u/platform';
const run = promisify(execFile);
const github = async (...args) =>
  (await run('gh', [...args, '--repo', REPOSITORY], { maxBuffer: 1 << 24 }))
    .stdout;

/** The newest published version, or null before the first release. */
async function published(gh) {
  try {
    return (
      await gh(
        'release',
        'download',
        POINTER,
        '--pattern',
        'VERSION',
        '--output',
        '-'
      )
    ).trim();
  } catch (error) {
    if (/release not found/iu.test(String(error.stderr))) return null;
    throw error;
  }
}

/**
 * Publishes one verified version, then points lumen-latest at it. The version
 * stays a draft until every file is uploaded, and neither release ever becomes
 * the latest release of this repository.
 */
export async function publish(directory, commit, gh = github) {
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error('Pass the full commit');
  const version = await readRelease(directory);
  const current = await published(gh);
  if (current && !newer(version, current))
    throw new Error(`Lumen ${current} is already published`);
  const tag = `lumen-v${version}`;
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
  if (!current)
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
  await gh(
    'release',
    'edit',
    POINTER,
    '--notes',
    `Names the newest Lumen version for installers and installed copies. All files: https://github.com/${REPOSITORY}/releases/tag/${tag}`
  );
  for (const name of POINTER_FILES)
    await gh('release', 'upload', POINTER, join(directory, name), '--clobber');
  return tag;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  console.log(`Published ${await publish(process.argv[2], process.argv[3])}`);
