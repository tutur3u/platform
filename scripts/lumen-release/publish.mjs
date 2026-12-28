import { execFile } from 'node:child_process';
import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { checkSigned, programsDigest } from './own-mac.mjs';
import {
  checkNewAddress,
  digest,
  newer,
  POINTER,
  pointerFiles,
  RELEASE_FILES,
  readRelease,
} from './release-files.mjs';

const REPOSITORY = 'tutur3u/platform';
const API = `repos/${REPOSITORY}`;
const UPLOADS = `https://uploads.github.com/${API}`;
const PINNED = new URL(
  '../../apps/lumen/app/desktop/release-key.json',
  import.meta.url
);
const TESTS = [1, 2, 3, 4].map(
  (part) => `Test without credentials (${part} of 4)`
);
const SHARED = [
  'Build without credentials',
  ...TESTS,
  'Sign and notarize the Mac app',
];
/** Builds and tests at GitHub. The Mac app is signed on our own Mac. */
export const UNSIGNED = '.github/workflows/lumen-unsigned-build.yaml';
/** The ways to release, and the jobs that a run of each has to have. */
export const JOBS = {
  '.github/workflows/lumen-release.yaml': [
    ...SHARED,
    'Wait for the checks of main',
  ],
  '.github/workflows/lumen-linux-release.yaml': SHARED,
  [UNSIGNED]: [
    'Build without credentials (1 of 2)',
    'Build without credentials (2 of 2)',
    ...TESTS,
    'Wait for the checks of main',
    'Compare both builds and sign the statement',
  ],
};
const run = promisify(execFile);
const github = async (...args) =>
  (await run('gh', ['api', ...args], { maxBuffer: 1 << 24 })).stdout;

/** Refuses a run that is not a complete and green release of this commit from main, or made other files. */
export async function checkRun(gh, id, commit, directory, signedHere) {
  if (!/^\d+$/u.test(id ?? ''))
    throw new Error('Pass the number of the release run');
  const run = JSON.parse(await gh(`${API}/actions/runs/${id}`));
  if (
    !Object.hasOwn(JOBS, run.path) ||
    run.event !== 'workflow_dispatch' ||
    run.head_branch !== 'main' ||
    run.head_sha !== commit
  )
    throw new Error(`Run ${id} is no release of this commit`);
  if (run.status !== 'completed' || run.conclusion !== 'success')
    throw new Error(`Run ${id} is not green: ${run.conclusion ?? run.status}`);
  const { total_count, jobs } = JSON.parse(
    await gh(`${API}/actions/runs/${id}/jobs?filter=latest&per_page=100`)
  );
  // A run is also green when a job was passed over, so each one is looked at.
  const missing = JOBS[run.path].filter(
    (name) => !jobs.some((job) => job.name === name)
  );
  const other = jobs.filter(({ conclusion }) => conclusion !== 'success');
  if (total_count !== jobs.length || missing.length || other.length)
    throw new Error(
      `Run ${id} did not finish every job: ${[...missing, ...other.map(({ name }) => name)].join(', ')}`
    );
  // The run stored its checksums as they are, so GitHub's digest is the one of the file.
  const own = run.path === UNSIGNED;
  const list = own ? 'PROGRAMS.sha256' : 'SHA256SUMS';
  const { artifacts } = JSON.parse(
    await gh(`${API}/actions/runs/${id}/artifacts?name=${list}`)
  );
  const sums = own
    ? await programsDigest(directory)
    : await digest(join(directory, list));
  if (artifacts.length !== 1 || artifacts[0].digest !== `sha256:${sums}`)
    throw new Error(`Run ${id} made other files`);
  if (own) await signedHere();
}

/** Signs the checksums for this version, after checking that installed copies trust the key. */
export async function signature(directory, version, privateKey, trusted) {
  const key = createPrivateKey(privateKey);
  const own = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const pinned = trusted ?? JSON.parse(await readFile(PINNED, 'utf8')).ed25519;
  if (own.toString('base64') !== pinned)
    throw new Error('Installed copies of Lumen do not trust this release key');
  const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
  return `${sign(null, Buffer.from(`lumen ${version}\n${sums}`), key).toString('base64')}\n`;
}

/** The commit behind each Lumen tag. Tags exist only for published releases. */
async function tags(gh) {
  const rows = await gh(
    '--paginate',
    `${API}/git/matching-refs/tags/lumen-`,
    '--jq',
    '.[] | .ref + " " + .object.sha'
  );
  return new Map(
    rows
      .split('\n')
      .filter(Boolean)
      .map((row) => row.replace('refs/tags/', '').split(' '))
  );
}

/** The published release of an existing tag. Anything else stops the run. */
const published = async (gh, tag) =>
  JSON.parse(await gh(`${API}/releases/tags/${tag}`));

const create = async (gh, tag, commit, name, body, ...fields) =>
  JSON.parse(
    await gh(
      '--method',
      'POST',
      `${API}/releases`,
      '-f',
      `tag_name=${tag}`,
      '-f',
      `target_commitish=${commit}`,
      '-f',
      `name=${name}`,
      '-f',
      `body=${body}`,
      '-f',
      'make_latest=false',
      ...fields
    )
  );

/** Uploads one file and returns it once GitHub holds exactly these bytes. */
async function upload(gh, release, file, name = basename(file)) {
  const asset = JSON.parse(
    await gh(
      '--method',
      'POST',
      `${UPLOADS}/releases/${release}/assets?name=${name}`,
      '-H',
      'Content-Type: application/octet-stream',
      '--input',
      file
    )
  );
  if (
    asset.name !== name ||
    asset.state !== 'uploaded' ||
    asset.digest !== `sha256:${await digest(file)}`
  )
    throw new Error(`${name} was not stored as sent`);
  return asset;
}

/** Refuses a published version that is not exactly these files. */
async function matches({ assets }, tag, files) {
  const found = new Map(
    assets.map(({ name, state, digest: sum }) => [name, `${state} ${sum}`])
  );
  let same = found.size === files.length;
  for (const file of files)
    same &&=
      found.get(basename(file)) === `uploaded sha256:${await digest(file)}`;
  if (!same) throw new Error(`${tag} is already published with other files`);
}

/** Replaces a file under its fixed name, which is missing only between two short requests. */
async function replace(gh, pointer, file, name) {
  const next = `next-${name}`;
  const remove = async (old) => {
    const asset = pointer.assets.find((item) => item.name === old);
    if (asset)
      await gh('--method', 'DELETE', `${API}/releases/assets/${asset.id}`);
  };
  await remove(next);
  const { id } = await upload(gh, pointer.id, file, next);
  await remove(name);
  await gh(
    '--method',
    'PATCH',
    `${API}/releases/assets/${id}`,
    '-f',
    `name=${name}`
  );
}

/**
 * Publishes one verified version of a green run, then points lumen-latest at it. The version
 * stays a draft until every file is stored, and neither release ever becomes
 * the latest release of this repository. Running it again after an interruption
 * finishes the same version. Each run changes only releases it found by an
 * existing tag or created itself, so a leftover draft is never published.
 */
export async function publish(
  directory,
  commit,
  release,
  { key, trusted, gh = github, ownMac, ask }
) {
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error('Pass the full commit');
  const version = await readRelease(directory);
  await checkNewAddress(version, ask);
  const signed = await signature(directory, version, key, trusted);
  await checkRun(gh, release, commit, directory, () =>
    checkSigned(directory, commit, version, ownMac)
  );
  const extra = await mkdtemp(join(tmpdir(), 'lumen-signature-'));
  try {
    const file = join(extra, 'SHA256SUMS.sig');
    await writeFile(file, signed);
    return await send(directory, commit, version, file, gh);
  } finally {
    await rm(extra, { recursive: true });
  }
}

async function send(directory, commit, version, signatureFile, gh) {
  const tag = `lumen-v${version}`;
  const files = [
    ...['SHA256SUMS', ...RELEASE_FILES].map((name) => join(directory, name)),
    signatureFile,
  ];
  const existing = await tags(gh);
  for (const name of existing.keys()) {
    const other = /^lumen-v(\d+\.\d+\.\d+)$/u.exec(name)?.[1];
    if (other && newer(other, version))
      throw new Error(`Lumen ${other} is already published`);
  }
  let pointer = existing.has(POINTER) ? await published(gh, POINTER) : null;
  if (existing.has(tag)) {
    if (existing.get(tag) !== commit)
      throw new Error(`${tag} already names another commit`);
    await matches(await published(gh, tag), tag, files);
  } else {
    const { id } = await create(
      gh,
      tag,
      commit,
      `Lumen ${version}`,
      'Lumen for Mac, Windows and Linux. Get it from https://tuturuuu.com/download#lumen',
      '-F',
      'draft=true'
    );
    for (const file of files) await upload(gh, id, file);
    await gh(
      '--method',
      'PATCH',
      `${API}/releases/${id}`,
      '-F',
      'draft=false',
      '-f',
      'make_latest=false'
    );
  }
  pointer ??= await create(
    gh,
    POINTER,
    commit,
    'Lumen: newest version',
    'Names the newest Lumen version for installers and installed copies.',
    '-F',
    'prerelease=true'
  );
  for (const [name, file] of pointerFiles(version))
    await replace(gh, pointer, join(directory, file), name);
  await gh(
    '--method',
    'PATCH',
    `${API}/releases/${pointer.id}`,
    '-f',
    `tag_name=${POINTER}`,
    '-f',
    `body=Names the newest Lumen version for installers and installed copies. All files: https://github.com/${REPOSITORY}/releases/tag/${tag}`,
    '-f',
    'make_latest=false'
  );
  return tag;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  console.log(
    `Published ${await publish(
      process.argv[2],
      process.argv[3],
      process.argv[4],
      {
        key: await readFile(process.env.LUMEN_RELEASE_KEY, 'utf8'),
      }
    )}`
  );
