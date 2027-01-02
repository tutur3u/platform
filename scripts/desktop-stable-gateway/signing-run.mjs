// Usage: signing-run.mjs, with SIGNING_RUN, CLOCK and GH_TOKEN, in a run on main.
// Which signing run is offered, and what has to come out of its locked file. The
// clock names no run and gets the newest green one of the timer. A person names
// one. Both only choose: the gateway decides whether it may be offered.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isVersion } from './publication.mjs';

const REPOSITORY = 'tutur3u/platform';
const WORKFLOW = 'desktop-stable-promotion.yaml';
const SEALED = 'Tuturuuu.release.age';
const SUM = /^[a-f0-9]{64}$/u;
/** GitHub deletes the locked release after this time. */
const KEPT = 14 * 86_400_000;

const isOne = (run, now) =>
  run.path === `.github/workflows/${WORKFLOW}` &&
  run.repository?.full_name === REPOSITORY &&
  run.head_repository?.full_name === REPOSITORY &&
  run.head_branch === 'main' &&
  run.event === 'schedule' &&
  run.run_attempt === 1 &&
  run.conclusion === 'success' &&
  now - Date.parse(run.created_at) < KEPT;

/**
 * The run and the two checksums of its locked release. A green run without a
 * receipt has found nothing new. For the clock that is a good end, and null.
 */
export async function signingRun({ id, clock }, read, readReceipt, now) {
  assert.ok(['true', 'false'].includes(clock), 'Unknown who started this');
  const isClock = clock === 'true';
  assert.equal(isClock, !id, 'A person names a run, and the clock does not');
  let run;
  if (isClock) {
    const { workflow_runs: runs } = await read(
      `actions/workflows/${WORKFLOW}/runs?branch=main&event=schedule&per_page=1`
    );
    [run] = runs;
    if (!run) return null;
  } else {
    assert.match(id, /^[1-9]\d{0,19}$/u, 'No number of a run');
    run = await read(`actions/runs/${id}`);
    assert.equal(String(run.id), id);
  }
  // Only the newest: an older one must not come out because this one is red.
  assert.ok(isOne(run, now), 'This run has made no Stable release');
  const number = String(run.id);
  const { artifacts } = await read(
    `actions/runs/${number}/artifacts?name=stable-receipt-${number}`
  );
  if (!artifacts.length) {
    assert.ok(isClock, 'This run has made nothing');
    return null;
  }
  assert.equal(artifacts.length, 1, 'Not one receipt');
  const receipt = await readReceipt(artifacts[0].id);
  const { version, run: signed, app, sha256 } = receipt;
  assert.equal(app, 'com.tuturuuu.desktop', 'The receipt of another app');
  assert.equal(String(signed), number, 'The receipt of another run');
  assert.ok(isVersion(version), 'The receipt names no public version');
  const [tar, sealed] = [sha256.release_tar, sha256[SEALED]];
  for (const sum of [tar, sealed]) assert.match(sum ?? '', SUM, 'No checksum');
  return { run: number, version, tar, sealed };
}

const askGitHub = (token) => async (path) => {
  const response = await fetch(
    `https://api.github.com/repos/${REPOSITORY}/${path}`,
    {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(30_000),
    }
  );
  assert.ok(response.ok, `GitHub answered ${response.status}`);
  return response;
};

/** The artifact is a zip with this one small file. */
const receiptReader = (ask) => async (id) => {
  const response = await ask(`actions/artifacts/${id}/zip`);
  const folder = mkdtempSync(join(tmpdir(), 'stable-receipt-'));
  try {
    const file = join(folder, 'receipt.zip');
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    return JSON.parse(
      execFileSync('unzip', ['-p', file, 'stable-receipt.json'], {
        encoding: 'utf8',
        maxBuffer: 1_000_000,
      })
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { SIGNING_RUN, CLOCK, GH_TOKEN, GITHUB_OUTPUT } = process.env;
  const ask = askGitHub(GH_TOKEN);
  const found = await signingRun(
    { id: SIGNING_RUN, clock: CLOCK },
    async (path) => (await ask(path)).json(),
    receiptReader(ask),
    Date.now()
  );
  if (found)
    for (const [name, value] of Object.entries(found))
      appendFileSync(GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(found ? JSON.stringify(found) : 'Nothing new to offer');
}
