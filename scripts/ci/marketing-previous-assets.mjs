// Keeps the scripts and styles of the live Marketing version available after
// the next release.
//
// The gateway can answer with a saved Marketing page for up to 65 minutes, and
// a Worker version serves only its own hashed files. Without the live
// version's files, a page saved before a release asks the new version for
// scripts that it does not have.
//
// The files come from the sealed archive that the live version was published
// from, never from the files that version carried for its own predecessor, so
// the set does not grow with each release. Every gap in the proof stops the
// release before anything is uploaded:
// - the publication receipt must name the version Cloudflare serves and the
//   commit its build-info reports;
// - the archive must have the hash that receipt recorded, and every file the
//   hash recorded when the archive was built;
// - a file that both builds name must be identical.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRegularFileSync } from '../safe-fs.js';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import { verifyVoidCfOutput } from './void-cf-publisher.mjs';

const REPO = 'tutur3u/platform';
const WORKFLOW = '.github/workflows/satellite-workers-production.yaml';
const APP = 'marketing';
const WORKER = 'tuturuuu-marketing';
const ARCHIVE = 'native.tar.gz';
const ARCHIVE_RECEIPT = 'marketing-native-artifact.json';
const SOURCE_PREFIX = 'dist/client/assets/';
const OUTPUT_PREFIX = '.cloudflare/output/v1/workers/default/assets/assets/';
const SHA = /^[0-9a-f]{40}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;
const VERSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const FILE_NAME = /^[\w-][\w.-]*\.(?:js|css)$/u;

/**
 * A saved page lives for up to 65 minutes (FRESH_SECONDS plus STALE_SECONDS in
 * apps/gateway/src/cache-rules.ts). A release carries only the files of the
 * version it replaces, so an earlier one would strand pages saved from the
 * version before that.
 */
export const MIN_RELEASE_GAP_MS = 70 * 60_000;
export const MAX_FILES = 600;
export const MAX_BYTES = 16 * 1024 * 1024;
/** Every GitHub read, download and archive step together. */
export const DEADLINE_MS = 120_000;
/**
 * Live versions whose files the next release must not carry, each as
 * `{ until, reason }`. An entry also lifts the 70 minutes and the need for a
 * verified live build. It is for a release that cannot wait or that must stop
 * serving a script of the live build. Saved pages can then ask for missing
 * files for up to 65 minutes. An entry counts only while its version is live
 * and before `until`, at most 48 hours ahead, so a forgotten one ends by
 * itself.
 */
export const WITHOUT_PREVIOUS_ASSETS = Object.freeze({});
export const MAX_EXCEPTION_MS = 48 * 60 * 60_000;
const MAX_RECEIPT_ZIP = 1024 * 1024;
const MAX_ARCHIVE_ZIP = 128 * 1024 * 1024;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The 90-day copy of the sealed archive that the publish job keeps. */
export const keptBuildName = (sha, run, attempt) =>
  `satellite-${APP}-build-${sha}-${run}-${attempt}`;

function githubClient(token, fetchImpl, signal) {
  assert.ok(token, 'GitHub read token is required');
  const api = `https://api.github.com/repos/${REPO}/`;
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
  };
  return {
    async json(route) {
      const response = await fetchImpl(`${api}${route}`, {
        headers,
        redirect: 'error',
        cache: 'no-store',
        signal,
      });
      assert.ok(response.ok, `GitHub answered ${response.status} for ${route}`);
      return response.json();
    },
    /** One artifact's zip, checked against the digest GitHub recorded. */
    async zip(artifact, maxBytes) {
      assert.ok(Number.isSafeInteger(artifact.id), 'Invalid artifact id');
      assert.match(artifact.digest ?? '', /^sha256:[0-9a-f]{64}$/u);
      assert.ok(
        artifact.size_in_bytes > 0 && artifact.size_in_bytes <= maxBytes,
        `${artifact.name} has an unexpected size`
      );
      const redirect = await fetchImpl(
        `${api}actions/artifacts/${artifact.id}/zip`,
        { headers, redirect: 'manual', signal }
      );
      const location = new URL(redirect.headers.get('location') ?? '');
      assert.ok(
        redirect.status === 302 && location.protocol === 'https:',
        `GitHub gave no download for ${artifact.name}`
      );
      // The signed storage URL needs no credentials, so it gets none.
      const response = await fetchImpl(location.href, {
        redirect: 'error',
        signal,
      });
      assert.ok(response.ok, `Download of ${artifact.name} failed`);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(
        `sha256:${sha256(bytes)}` === artifact.digest,
        `${artifact.name} differs from the digest GitHub recorded`
      );
      return bytes;
    },
  };
}

/** Every artifact of a run; a round that releases all apps has many. */
async function runArtifacts(github, runId) {
  const artifacts = [];
  for (let page = 1; page <= 10; page += 1) {
    const result = await github.json(
      `actions/runs/${runId}/artifacts?per_page=100&page=${page}`
    );
    artifacts.push(...result.artifacts);
    if (result.artifacts.length < 100) return artifacts;
  }
  throw new Error(`Run ${runId} has too many artifacts`);
}

/**
 * Runs an archive tool inside the step's deadline, without the job's
 * credentials in its environment.
 */
function tool({ endsAt }, command, args, options = {}) {
  const timeout = endsAt - Date.now();
  assert.ok(timeout > 0, 'Keeping the previous Marketing files took too long');
  return execFileSync(command, args, {
    env: { PATH: process.env.PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout,
    ...options,
  });
}

function unzipMember(work, zip, member, maxBytes) {
  const file = join(work.directory, 'artifact.zip');
  writeFileSync(file, zip, { mode: 0o600 });
  return tool(work, 'unzip', ['-p', file, member], { maxBuffer: maxBytes });
}

/**
 * The run and receipt that published `version` from `commit`. Runs are limited
 * to this workflow at that commit, which the publisher requires to be an
 * ancestor of the release, so the workflow that wrote the receipt is on main.
 */
export async function livePublication(github, { commit, version }, work) {
  assert.match(commit ?? '', SHA, 'The live Marketing commit is unknown');
  assert.match(version ?? '', VERSION, 'The live Marketing version is unknown');
  const { workflow_runs: runs } = await github.json(
    `actions/workflows/satellite-workers-production.yaml/runs?head_sha=${commit}&event=workflow_dispatch&per_page=100`
  );
  assert.ok(Array.isArray(runs), 'GitHub returned no release runs');
  for (const run of runs) {
    if (
      run.head_sha !== commit ||
      run.event !== 'workflow_dispatch' ||
      run.path?.split('@')[0] !== WORKFLOW ||
      run.repository?.full_name !== REPO ||
      run.head_repository?.full_name !== REPO
    )
      continue;
    const artifacts = await runArtifacts(github, run.id);
    const prefix = `satellite-${APP}-${commit}-${run.id}-`;
    for (const artifact of artifacts) {
      const attempt = artifact.name.startsWith(prefix)
        ? artifact.name.slice(prefix.length)
        : '';
      if (!/^[1-9]\d*$/u.test(attempt) || artifact.expired) continue;
      const receipt = JSON.parse(
        unzipMember(
          work,
          await github.zip(artifact, MAX_RECEIPT_ZIP),
          `${APP}-serving-publication.json`,
          MAX_RECEIPT_ZIP
        ).toString('utf8')
      );
      if (receipt.version !== version) continue;
      assert.ok(
        receipt.app === APP &&
          receipt.worker === WORKER &&
          receipt.mode === 'publish' &&
          receipt.sourceSha === commit &&
          String(receipt.run?.id) === String(run.id) &&
          String(receipt.run?.attempt) === attempt,
        'The receipt of the live Marketing version belongs to another release'
      );
      assert.match(
        receipt.artifact?.sha256 ?? '',
        SHA256,
        'The live Marketing receipt records no archive hash'
      );
      return { receipt, artifacts, runId: run.id, attempt };
    }
  }
  throw new Error(
    `No publication receipt names the live Marketing version ${version} at ${commit}`
  );
}

/** Refuses a release while pages from before the live version can be saved. */
export function assertReleaseGap(receipt, now) {
  const liveSince = Date.parse(receipt.steps?.at(-1)?.at ?? '');
  assert.ok(
    Number.isFinite(liveSince),
    'The live Marketing receipt has no time'
  );
  const earliest = liveSince + MIN_RELEASE_GAP_MS;
  assert.ok(
    now >= earliest,
    `Marketing releases need 70 minutes between them; the next one can start at ${new Date(earliest).toISOString()}`
  );
}

/** The sealed archive whose hash the live version's receipt recorded. */
async function liveArchive(github, publication, commit, work) {
  const { receipt, artifacts, runId, attempt } = publication;
  const names = [
    keptBuildName(commit, runId, attempt),
    `${APP}-native-${commit}-production`,
  ];
  for (const name of names)
    for (const artifact of artifacts) {
      if (artifact.name !== name || artifact.expired) continue;
      const bytes = unzipMember(
        work,
        await github.zip(artifact, MAX_ARCHIVE_ZIP),
        ARCHIVE,
        MAX_ARCHIVE_ZIP
      );
      if (sha256(bytes) === receipt.artifact.sha256) return bytes;
    }
  throw new Error(
    `GitHub no longer has the build that the live Marketing version was published from (${commit})`
  );
}

/**
 * The scripts and styles of a sealed archive, plus the recorded hash of every
 * file it has under /assets/.
 */
export function archivedAssets(archive, commit, work) {
  const file = join(work.directory, ARCHIVE);
  const root = join(work.directory, 'live-build');
  writeFileSync(file, archive, { mode: 0o600 });
  mkdirSync(root, { mode: 0o700 });
  tool(work, 'tar', [
    '-xzf',
    file,
    '-C',
    root,
    ARCHIVE_RECEIPT,
    SOURCE_PREFIX.slice(0, -1),
  ]);
  const sealed = JSON.parse(
    readRegularFileSync(join(root, ARCHIVE_RECEIPT), { encoding: 'utf8' })
  );
  assert.ok(
    sealed.sourceSha === commit && sealed.worker === WORKER,
    'The live Marketing archive belongs to another build'
  );
  const hashes = new Map();
  const files = new Map();
  let total = 0;
  for (const [path, hash] of Object.entries(sealed.files)) {
    if (!path.startsWith(SOURCE_PREFIX)) continue;
    const name = path.slice(SOURCE_PREFIX.length);
    assert.match(hash, SHA256, `${name} has no recorded hash`);
    hashes.set(name, hash);
    if (!/\.(?:js|css)$/u.test(name)) continue;
    assert.match(name, FILE_NAME, `Unexpected Marketing asset name ${name}`);
    const bytes = readRegularFileSync(join(root, path), {
      maxBytes: MAX_BYTES,
    });
    assert.ok(
      sha256(bytes) === hash,
      `${name} differs from its hash in the live Marketing build`
    );
    total += bytes.length;
    files.set(name, bytes);
  }
  assert.ok(
    files.size > 0,
    'The live Marketing build has no scripts or styles'
  );
  assert.ok(
    files.size <= MAX_FILES && total <= MAX_BYTES,
    `The live Marketing build exceeds the limit for kept files (${files.size} files, ${total} bytes)`
  );
  return { files, hashes };
}

/**
 * Adds the live build's files that the new Build Output does not have, then
 * seals the output again. Nothing is written until every check has passed.
 */
export function addPreviousAssets(outDir, { files, hashes }, source) {
  const receipt = verifyVoidCfOutput(outDir);
  assert.equal(receipt.worker, WORKER, 'Only Marketing keeps previous assets');
  assert.ok(!receipt.previousAssets, 'Previous assets were already added');
  for (const [name, hash] of hashes) {
    const current = receipt.files[OUTPUT_PREFIX + name];
    assert.ok(
      current === undefined || current === hash,
      `/assets/${name} differs between the live and the new Marketing build`
    );
  }
  const added = [...files].filter(
    ([name]) => receipt.files[OUTPUT_PREFIX + name] === undefined
  );
  for (const [name] of added)
    assert.ok(
      !existsSync(join(outDir, OUTPUT_PREFIX + name)),
      `/assets/${name} is in the output but not in its receipt`
    );
  let bytes = 0;
  const kept = {};
  for (const [name, content] of added) {
    writeFileSync(join(outDir, OUTPUT_PREFIX + name), content, { flag: 'wx' });
    bytes += content.length;
    kept[`/assets/${name}`] = hashes.get(name);
    receipt.files[OUTPUT_PREFIX + name] = hashes.get(name);
  }
  receipt.assetCount += added.length;
  receipt.previousAssets = { ...source, files: kept };
  receipt.treeSha256 = buildOutputTreeDigest(outDir);
  writeFileSync(
    join(outDir, 'void-cf-receipt.json'),
    `${JSON.stringify(receipt, null, 2)}\n`
  );
  verifyVoidCfOutput(outDir);
  return { ...source, files: added.length, bytes };
}

/** Why the live version's files stay out of this release, if they do. */
export function exceptionReason(exceptions, version, now) {
  if (!Object.hasOwn(exceptions, version ?? '')) return undefined;
  const { until, reason } = exceptions[version];
  const left = Date.parse(until) - now;
  assert.ok(
    left <= MAX_EXCEPTION_MS && /\S/u.test(reason ?? ''),
    'An exception from previous assets needs a reason and an end within 48 hours'
  );
  return left > 0 ? reason : undefined;
}

/**
 * Adds the live Marketing version's scripts and styles to the new output.
 * `commit` is the live build-info commit and `version` the version that
 * Cloudflare serves, both as the publisher read them for this release.
 */
export async function keepPreviousAssets(
  { outDir, commit, version, token },
  {
    fetchImpl = fetch,
    now = Date.now,
    record,
    deadlineMs = DEADLINE_MS,
    exceptions = WITHOUT_PREVIOUS_ASSETS,
  } = {}
) {
  const reason = exceptionReason(exceptions, version, now());
  if (reason) {
    const skipped = { commit, version, files: 0, reason };
    record?.('previous-assets', skipped);
    return skipped;
  }
  const github = githubClient(
    token,
    fetchImpl,
    AbortSignal.timeout(deadlineMs)
  );
  const directory = mkdtempSync(
    join(process.env.RUNNER_TEMP || tmpdir(), 'marketing-previous-')
  );
  const work = { directory, endsAt: Date.now() + deadlineMs };
  try {
    const publication = await livePublication(
      github,
      { commit, version },
      work
    );
    assertReleaseGap(publication.receipt, now());
    const archive = await liveArchive(github, publication, commit, work);
    const summary = addPreviousAssets(
      outDir,
      archivedAssets(archive, commit, work),
      {
        commit,
        version,
        archiveSha256: publication.receipt.artifact.sha256,
      }
    );
    record?.('previous-assets', summary);
    return summary;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Runs before the upload, after the publisher listed the new build's own
 * files for its page checks. Apps other than Marketing upload their output
 * unchanged.
 */
export async function prepareUpload(
  config,
  { outDir, receiptPath, serving, env, record },
  keep = keepPreviousAssets
) {
  if (!config.keepsPreviousAssets) return;
  const { preimage } = JSON.parse(
    readRegularFileSync(receiptPath, { encoding: 'utf8' })
  );
  assert.equal(
    preimage?.servingVersion,
    serving,
    'The live version differs from the captured one'
  );
  await keep(
    {
      outDir,
      commit: preimage.liveBuild,
      version: serving,
      token: env.GITHUB_TOKEN,
    },
    { record }
  );
}
