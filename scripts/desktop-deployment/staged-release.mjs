// Holds a signed package between jobs in a private draft release. Actions
// artifacts of a public repository can be downloaded by any signed-in GitHub
// user, so a signed package must never be uploaded as one before approval.
//   stage    create this run's draft and upload the signed package
//   fetch    download it by asset ID and check its SHA-256
//   discard  delete every draft of this run
//   expire   delete drafts of ended runs and drafts older than seven days
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync } from 'node:fs';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runCommand } from './command.mjs';
import { DESKTOP_PLATFORMS } from './platforms.mjs';
import { verifyPublication } from './verify-publication.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[a-f0-9]{40}$/u;
const DIGEST = /^[a-f0-9]{64}$/u;
const ID = /^[1-9]\d*$/u;
// Never `desktop-v…`: release listings and the in-app updater read that prefix.
const TAG = /^desktop-staged-[1-9]\d*-[1-9]\d*$/u;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const STAGED_AT = 'Staged at ';
const FILES = [DESKTOP_PLATFORMS.macos.name, 'verified-macos.json'];

const json = (execute, args) =>
  JSON.parse(
    execute('gh', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 60_000,
      maxBuffer: 64 * 1024 * 1024,
    })
  );

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export function stagedTag({ run, attempt }) {
  if (!ID.test(run ?? '') || !ID.test(attempt ?? ''))
    throw new Error('Invalid workflow run identity');
  return `desktop-staged-${run}-${attempt}`;
}

function remove(id, execute) {
  execute(
    'gh',
    ['api', '--method', 'DELETE', `repos/${REPOSITORY}/releases/${id}`],
    { stdio: 'inherit', timeout: 60_000 }
  );
}

/** Reads one of this workflow's own drafts; refuses anything published. */
function readStaged(id, run, execute) {
  if (!ID.test(id ?? '')) throw new Error('Invalid staged release ID');
  const release = json(execute, ['api', `repos/${REPOSITORY}/releases/${id}`]);
  if (
    String(release?.id) !== id ||
    release.draft !== true ||
    !TAG.test(release.tag_name ?? '') ||
    !release.tag_name.startsWith(`desktop-staged-${run}-`)
  )
    throw new Error("Not this run's private draft");
  return release;
}

export async function stage(
  { directory, source, run, attempt, now = Date.now() },
  execute = runCommand
) {
  const tag = stagedTag({ run, attempt });
  const [asset] = await verifyPublication(directory, source, run, 'macos');
  // Created empty and checked as private before any signed byte is uploaded.
  const release = json(execute, [
    'api',
    '--method',
    'POST',
    `repos/${REPOSITORY}/releases`,
    '-f',
    `tag_name=${tag}`,
    '-f',
    `target_commitish=${source}`,
    '-f',
    `name=${tag}`,
    // GitHub dates a release by its commit, so the draft records its own age.
    '-f',
    `body=${STAGED_AT}${new Date(now).toISOString()}`,
    '-F',
    'draft=true',
    '-F',
    'prerelease=true',
    '-f',
    'make_latest=false',
  ]);
  const id = String(release?.id);
  try {
    readStaged(id, run, execute);
    execute(
      'gh',
      [
        'release',
        'upload',
        tag,
        '--repo',
        REPOSITORY,
        ...FILES.map((name) => join(directory, name)),
      ],
      { stdio: 'inherit', timeout: 15 * 60_000 }
    );
    const uploaded = readStaged(id, run, execute).assets?.find(
      ({ name }) => name === asset.name
    );
    if (
      uploaded?.state !== 'uploaded' ||
      uploaded.digest !== `sha256:${asset.sha256}`
    )
      throw new Error('The private draft holds a different package');
  } catch (error) {
    if (ID.test(id)) remove(id, execute);
    throw error;
  }
  return { id, sha256: asset.sha256 };
}

export async function fetchStaged(
  { directory, id, sha256, source, run },
  execute = runCommand
) {
  if (!SHA.test(source ?? '') || !DIGEST.test(sha256 ?? ''))
    throw new Error('Invalid staged package identity');
  const release = readStaged(id, run, execute);
  if (release.target_commitish !== source)
    throw new Error('The staged package belongs to another commit');
  const { assets } = release;
  if (
    !Array.isArray(assets) ||
    assets.length !== FILES.length ||
    !FILES.every((name) =>
      assets.some((item) => item.name === name && item.state === 'uploaded')
    )
  )
    throw new Error('The private draft is incomplete');
  await mkdir(directory, { recursive: true });
  for (const name of FILES) {
    const asset = assets.find((item) => item.name === name);
    const file = openSync(join(directory, name), 'wx');
    try {
      execute(
        'gh',
        [
          'api',
          '-H',
          'Accept: application/octet-stream',
          `repos/${REPOSITORY}/releases/assets/${asset.id}`,
        ],
        { stdio: ['ignore', file, 'inherit'], timeout: 15 * 60_000 }
      );
    } finally {
      closeSync(file);
    }
  }
  const { name } = DESKTOP_PLATFORMS.macos;
  if ((await sha256File(join(directory, name))) !== sha256)
    throw new Error('The staged package differs from the signed one');
}

function listStaged(execute) {
  return execute(
    'gh',
    [
      'api',
      '--paginate',
      `repos/${REPOSITORY}/releases?per_page=100`,
      '--jq',
      '.[] | select(.draft and (.tag_name | startswith("desktop-staged-"))) | [.id, .tag_name, .body] | @tsv',
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    }
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'));
}

// One unreadable or already deleted draft must not keep the others.
function removeEach(rows, execute) {
  const removed = [];
  const errors = [];
  for (const [id, tag, problem] of rows) {
    try {
      if (problem) throw new Error(problem);
      readStaged(id, tag.split('-')[2], execute);
      remove(id, execute);
      removed.push(tag);
    } catch (error) {
      errors.push(new Error(`Staged release ${id}: ${error.message}`));
    }
  }
  if (errors.length)
    throw new AggregateError(
      errors,
      errors.map(({ message }) => message).join('\n')
    );
  return removed;
}

export function discard({ run }, execute = runCommand) {
  if (!ID.test(run ?? '')) throw new Error('Invalid workflow run identity');
  return removeEach(
    listStaged(execute)
      .filter(([, tag]) => tag.startsWith(`desktop-staged-${run}-`))
      .map(([id, tag]) => [id, tag]),
    execute
  );
}

// A run that waits for approval is not completed, so it keeps its draft for up
// to seven days. A completed run never needs the draft again: a rerun signs anew.
function runEnded(tag, execute) {
  if (!TAG.test(tag)) throw new Error('unexpected tag');
  const run = tag.split('-')[2];
  const found = json(execute, [
    'api',
    `repos/${REPOSITORY}/actions/runs/${run}`,
  ]);
  if (String(found?.id) !== run || typeof found.status !== 'string')
    throw new Error('unreadable workflow run');
  return found.status === 'completed';
}

export function expire(now = Date.now(), execute = runCommand) {
  return removeEach(
    listStaged(execute).flatMap(([id, tag, body = '']) => {
      const age = now - Date.parse(body.replace(STAGED_AT, ''));
      if (age >= MAX_AGE_MS) return [[id, tag]];
      try {
        if (runEnded(tag, execute)) return [[id, tag]];
      } catch (error) {
        return [[id, tag, error.message]];
      }
      return Number.isFinite(age) ? [] : [[id, tag, 'unreadable staging time']];
    }),
    execute
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { env } = process;
  if (
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_REPOSITORY !== REPOSITORY
  )
    throw new Error('Staged desktop releases belong to main');
  const context = {
    directory: join(env.RUNNER_TEMP, 'desktop-artifacts'),
    id: env.STAGED_RELEASE_ID,
    sha256: env.STAGED_SHA256,
    source: env.GITHUB_SHA,
    run: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
  };
  const command = process.argv[2];
  if (command === 'stage') {
    const { id, sha256 } = await stage(context);
    await appendFile(env.GITHUB_OUTPUT, `release_id=${id}\nsha256=${sha256}\n`);
  } else if (command === 'fetch') {
    await fetchStaged(context);
  } else if (command === 'discard')
    console.log(`Removed ${discard(context).length} staged releases.`);
  else if (command === 'expire')
    console.log(`Removed ${expire().length} unneeded staged releases.`);
  else throw new Error('Unknown staged release command');
}
