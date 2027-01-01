import assert from 'node:assert/strict';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { BUILD_STAMP_HEADER, stampValue } from './serving-worker-stamp.mjs';

const settleMs = 120_000;
const totalMs = 240_000;
const intervalMs = 2_500;
const minSettledMs = 10_000;
const minMatches = 5;
const rounds = 3;
const buildInfoPath = '/api/build-info';
const sha = /^[a-f0-9]{40}$/u;
const stamp = /^[a-z0-9-]{1,63}@[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

export function freshIdentityFetch(url, init, open = httpsRequest) {
  return new Promise((resolve, reject) => {
    const request = open(
      url,
      {
        agent: false,
        headers: Object.fromEntries(init.headers),
        signal: init.signal,
        method: 'GET',
      },
      (response) => {
        const status = response.statusCode;
        const body = [204, 205, 304].includes(status)
          ? null
          : Readable.toWeb(response);
        if (body === null) response.resume();
        resolve(new Response(body, { status, headers: response.headers }));
      }
    );
    request.once('error', reject);
    request.end();
  });
}

function readHeader(headers, name, format) {
  const value = headers?.get(name);
  return format.test(value ?? '') ? value : null;
}

async function identity(response) {
  const text = await response?.json().catch(() => null);
  const commit = sha.test(text?.commitHash ?? '') ? text.commitHash : null;
  const workerVersion = readHeader(
    response?.headers,
    BUILD_STAMP_HEADER,
    stamp
  );
  const ray = readHeader(
    response?.headers,
    'cf-ray',
    /^[a-f0-9]{8,32}-[A-Z]{3}$/u
  );
  const cache = readHeader(
    response?.headers,
    'cf-cache-status',
    /^[A-Z_-]{1,24}$/u
  );
  const age = readHeader(response?.headers, 'age', /^\d{1,10}$/u);
  const ageSeconds = age === null ? null : Number(age);
  return {
    commit,
    workerVersion,
    ray,
    location: ray?.slice(-3) ?? null,
    cache,
    age: ageSeconds,
    status: response?.status ?? null,
    readable:
      response?.status === 200 &&
      response.headers.get('x-tuturuuu-runtime') === 'native' &&
      text?.appName === 'tasks' &&
      commit !== null &&
      !(ageSeconds > 0) &&
      !['HIT', 'STALE', 'UPDATING', 'REVALIDATED'].includes(cache),
  };
}

export async function qualifyTasksPreview({
  origin,
  worker,
  sourceSha,
  previousSha,
  version,
  previousVersion,
  stagedAt,
  endsAt = Infinity,
  fetchIdentity,
  fetchSmoke,
  runSmoke,
  smokeMatches,
  record,
  now = () => performance.now(),
  pause = delay,
}) {
  const candidate = stampValue(worker, version);
  const previous = stampValue(worker, previousVersion);
  const totalDeadline = Math.min(stagedAt + totalMs, endsAt);
  const signal = AbortSignal.timeout(
    Math.max(0, Math.ceil(totalDeadline - now()))
  );

  function checkDeadline() {
    assert.ok(
      !signal.aborted && now() < totalDeadline,
      'Tasks preview qualification timed out'
    );
  }

  async function observe(response, round, phase) {
    const elapsedMs = Math.round(now() - stagedAt);
    const seen = await identity(response);
    record({ type: 'identity', elapsedMs, round, phase, ...seen });
    if (
      seen.commit !== null &&
      seen.commit !== sourceSha &&
      seen.commit !== previousSha
    )
      throw new Error(`Unexpected Tasks preview commit ${seen.commit}`);
    const rawVersion = response?.headers.get(BUILD_STAMP_HEADER);
    if (seen.commit === previousSha || rawVersion === previous) return 'old';
    if (!seen.readable || (rawVersion !== null && rawVersion !== candidate))
      return 'unreadable';
    return 'candidate';
  }

  async function settle(round, phase) {
    const deadline = Math.min(now() + settleMs, totalDeadline);
    const window = AbortSignal.any([
      signal,
      AbortSignal.timeout(Math.max(0, Math.ceil(deadline - now()))),
    ]);
    let matches = 0;
    let firstMatch = 0;
    while (now() < deadline && !window.aborted) {
      let response;
      try {
        response = await fetchIdentity(new URL(buildInfoPath, origin), {
          signal: window,
        });
      } catch {
        // The missing reply is evidence and breaks the consecutive run.
      }
      const result = await observe(response, round, phase);
      if (window.aborted || now() >= deadline) break;
      if (result === 'old' && phase === 'after') return false;
      if (result === 'candidate') {
        if (matches === 0) firstMatch = now();
        matches++;
        if (matches >= minMatches && now() - firstMatch >= minSettledMs)
          return true;
      } else {
        matches = 0;
      }
      await pause(Math.min(intervalMs, deadline - now()), undefined, {
        signal: window,
      }).catch((error) => {
        if (!window.aborted) throw error;
      });
    }
    checkDeadline();
    throw new Error('Tasks preview identity did not settle within 120 seconds');
  }

  for (let round = 1; round <= rounds; round++) {
    checkDeadline();
    await settle(round, 'before');
    let mismatched = false;
    let identityFailure;
    const report = await runSmoke(async (url, init) => {
      if (identityFailure) throw identityFailure;
      checkDeadline();
      const path = new URL(url).pathname;
      const isIdentity = path === buildInfoPath;
      const request = isIdentity ? fetchIdentity : fetchSmoke;
      let response;
      try {
        response = await request(url, { ...init, signal });
      } catch (error) {
        if (isIdentity) await observe(undefined, round, 'smoke');
        throw error;
      }
      const rawVersion = response.headers.get(BUILD_STAMP_HEADER);
      const wrongVersion = rawVersion !== null && rawVersion !== candidate;
      if (wrongVersion) mismatched = true;
      if (isIdentity) {
        try {
          const result = await observe(response.clone(), round, 'smoke');
          if (result === 'old') mismatched = true;
          else if (result !== 'candidate' && !wrongVersion)
            throw new Error('Unreadable Tasks preview smoke identity');
        } catch (error) {
          identityFailure = error;
          throw error;
        }
      } else {
        record({
          type: 'smoke-response',
          round,
          path,
          workerVersion: readHeader(
            response.headers,
            BUILD_STAMP_HEADER,
            stamp
          ),
          status: response.status,
        });
      }
      return response;
    });
    if (identityFailure) throw identityFailure;
    checkDeadline();
    assert.ok(smokeMatches(report), 'Tasks version override smoke failed');
    if (!mismatched && (await settle(round, 'after'))) return report;
    record({
      type: 'void-smoke',
      round,
      reason: mismatched ? 'smoke-identity' : 'post-smoke-old',
    });
  }
  throw new Error('Tasks preview smoke was void in all three rounds');
}
