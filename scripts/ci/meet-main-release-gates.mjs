import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  SHA,
  admitMainRelease,
  gitEnvironment,
  stop,
  writeSummary,
} from './meet-release-gates.mjs';
import { readJson } from './meet-standalone-release.mjs';

/**
 * The main-ref release gates on their own, for a main-ref Meet publication
 * that does not go through `meet-standalone-release.mjs` admission (the
 * realtime-only dispatch in meet-realtime-cloudflare.yaml). It checks the
 * same EP-4 ancestry, EP-2 CodeQL and EP-3 migration receipts, prints them in
 * the run summary and fails closed.
 */
export async function admitMainGates({
  env = process.env,
  run = execFileSync,
  fetcher = fetch,
  mainGates = admitMainRelease,
  receipt = (value) => {
    if (env.RUNNER_TEMP)
      writeFileSync(
        join(env.RUNNER_TEMP, 'meet-main-release-gates.json'),
        JSON.stringify(value)
      );
  },
} = {}) {
  let phase = 'invocation';
  const gates = {};
  try {
    if (
      env.GITHUB_REPOSITORY !== 'tutur3u/platform' ||
      env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      !SHA.test(env.SOURCE_SHA ?? '')
    )
      stop('MEET_RELEASE_DISPATCH');
    if (!env.GH_TOKEN) stop('MEET_RELEASE_CI_CREDENTIAL');
    const git = (args) =>
      run('git', args, {
        encoding: 'utf8',
        env: gitEnvironment(),
        timeout: 30_000,
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    phase = 'ancestry';
    git(['cat-file', '-e', `${env.SOURCE_SHA}^{commit}`]);
    git(['fetch', '--no-tags', 'origin', 'refs/heads/main']);
    try {
      git(['merge-base', '--is-ancestor', env.SOURCE_SHA, 'FETCH_HEAD']);
    } catch (error) {
      if (error.status === 1) stop('MEET_RELEASE_NOT_ON_MAIN');
      throw error;
    }
    gates.ancestry = {
      source: env.SOURCE_SHA,
      originMain: git(['rev-parse', 'FETCH_HEAD']),
    };
    await mainGates({
      source: env.SOURCE_SHA,
      runId: env.GITHUB_RUN_ID,
      git,
      readJson: (url) => readJson(url, env.GH_TOKEN, fetcher),
      gates,
      setPhase: (next) => {
        phase = next;
      },
    });
    phase = 'complete';
    const result = {
      guardCode: 'MEET_RELEASE_ADMITTED',
      phase,
      source: env.SOURCE_SHA,
      gates,
    };
    receipt(result);
    return result;
  } catch (error) {
    const result = {
      guardCode: error.guardCode ?? 'MEET_RELEASE_OPERATION_FAILED',
      phase,
      source: env.SOURCE_SHA,
      ...(error.detail === undefined ? {} : { detail: error.detail }),
      gates,
    };
    receipt(result);
    throw Object.assign(new Error(`${result.guardCode}:${phase}`), result);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  admitMainGates()
    .then((result) => {
      writeSummary(process.env, result);
      console.log(result.guardCode);
    })
    .catch((error) => {
      writeSummary(process.env, {
        source: process.env.SOURCE_SHA,
        guardCode: error.guardCode ?? 'MEET_RELEASE_OPERATION_FAILED',
        phase: error.phase ?? 'invocation',
        detail: error.detail,
        gates: error.gates ?? {},
      });
      console.error(error.guardCode ?? 'MEET_RELEASE_OPERATION_FAILED');
      process.exitCode = 1;
    });
}
