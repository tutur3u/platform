#!/usr/bin/env node
// Deletes the app files that a React Native store run handed between its jobs,
// then reads back that GitHub lists none. Artifacts of a public repository can
// be downloaded by anyone signed in, so no app file outlives its run.
//
// Touches only this run's artifacts, by exact ID, and only names the run
// creates. Fails when an app file, or a file it does not know, is still listed.
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const REPOSITORY = 'tutur3u/platform';
const APP_FILES = new Set(['rn-unsigned-android', 'rn-unsigned-ios']);
/** Receipts hold checksums and store results, never an app file. */
const RECEIPT = /^rn-receipt-(?:android|ios)-[1-9]\d*$/u;
const ATTEMPTS = 12;
const PAUSE_MS = 5000;
const ID = /^[1-9]\d*$/u;

async function listArtifacts(request, runId) {
  const found = [];
  for (let page = 1; page <= 10; page++) {
    const { status, body } = await request(
      'GET',
      `/repos/${REPOSITORY}/actions/runs/${runId}/artifacts?per_page=100&page=${page}`
    );
    assert.equal(status, 200, 'GitHub did not list the artifacts');
    assert(Array.isArray(body?.artifacts), 'The artifact list is unreadable');
    found.push(...body.artifacts);
    if (body.artifacts.length < 100) return found;
  }
  throw new Error('This run has too many artifacts to read');
}

/**
 * `compiledId` is the artifact the compile job reported, if it got that far. It
 * is checked by ID as well, because a list can lag behind.
 */
export async function removeAppFiles({
  runId,
  compiledId = '',
  request,
  pause = delay,
}) {
  assert.match(String(runId ?? ''), ID, 'The run ID is missing');
  assert(compiledId === '' || ID.test(compiledId), 'Invalid artifact ID');
  const deleted = new Set();
  let clean = 0;
  let left = [];
  let problem = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await pause(PAUSE_MS);
    try {
      left = [];
      problem = '';
      const listed = await listArtifacts(request, runId);
      for (const artifact of listed) {
        if (artifact.expired === true || RECEIPT.test(artifact.name)) continue;
        assert(Number.isSafeInteger(artifact.id), 'An artifact has no ID');
        // The list is already limited to this run; its own field must agree.
        const own = String(artifact.workflow_run?.id) === String(runId);
        left.push(artifact.name);
        if (!own || !APP_FILES.has(artifact.name)) continue;
        await remove(artifact.id);
      }
      if (compiledId && !left.length) {
        const path = `/repos/${REPOSITORY}/actions/artifacts/${compiledId}`;
        const { status, body } = await request('GET', path);
        if (
          status === 200 &&
          body?.expired !== true &&
          APP_FILES.has(body?.name) &&
          String(body?.workflow_run?.id) === String(runId)
        ) {
          left.push(body.name);
          await remove(compiledId);
        } else
          assert(
            status === 404 || status === 410 || body?.expired === true,
            'The compiled file could not be checked'
          );
      }
    } catch (error) {
      problem = error.message;
    }
    // Two clean readings in a row, so that one stale answer is not proof.
    clean = left.length || problem ? 0 : clean + 1;
    if (clean === 2) return { deleted: [...deleted] };
  }
  throw new Error(
    problem ||
      `Still listed on GitHub: ${[...new Set(left)]
        .map((name) =>
          /^[\w.-]{1,80}$/u.test(name) ? name : 'an unknown file'
        )
        .join(', ')}`
  );

  async function remove(id) {
    const { status } = await request(
      'DELETE',
      `/repos/${REPOSITORY}/actions/artifacts/${id}`
    );
    assert([204, 404, 410].includes(status), 'GitHub did not delete a file');
    deleted.add(Number(id));
  }
}

async function main() {
  const { env } = process;
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
  assert(env.GH_TOKEN, 'GH_TOKEN is required');
  const request = async (method, path) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    return {
      status: response.status,
      body: response.status === 200 ? await response.json() : null,
    };
  };
  const { deleted } = await removeAppFiles({
    runId: env.GITHUB_RUN_ID,
    compiledId: env.COMPILED_ARTIFACT_ID ?? '',
    request,
  });
  const line = `App files deleted from this run: ${deleted.length}. None is listed.`;
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main().catch((error) => {
    console.error(
      `::error title=App files may be left on GitHub::${error.message}`
    );
    process.exitCode = 1;
  });
