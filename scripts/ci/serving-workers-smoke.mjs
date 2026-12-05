// 0% override smoke for serving-worker publication (serving-workers.mjs).
//
// A deployment write reaches the edge machine by machine. Until a machine
// knows the staged deployment it ignores the version-override header and
// answers with the serving version. One override build-info hit therefore
// does not prove that the next request reaches the candidate. A page read
// from the serving version references serving-only assets; checked against
// the candidate, which correctly lacks them, they answer 404 and fail a
// sound version.
//
// The smoke therefore:
// - waits for consecutive override build-info hits, not a single hit;
// - attributes each override page to the candidate by checking that every
//   asset it references is in the sealed artifact, re-probes a page that
//   references assets outside the seal, and fails a page that still does
//   after the last read (its assets may answer 200 from a lagging machine);
// - re-checks a non-200 asset only when the seal contains it, so a 200 from
//   a lagging machine never passes an asset the candidate lacks;
// - stops at a deadline measured from the stage write, bounding every read
//   and retry inside it, so the caller always reaches its restore path.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** Where void-cf-output.mjs writes the static assets of a sealed build. */
export const SEALED_ASSETS_DIR = '.cloudflare/output/v0/workers/default/assets';

/** Longest the smoke may run, measured from the start of the 0% stage. */
export const SMOKE_DEADLINE_MS = 150_000;

export class SmokeDeadlineError extends Error {}

export const SMOKE_TIMING = {
  reach: { streak: 3, attempts: 18, missMs: 5000, hitMs: 1000 },
  page: { attempts: 6, delayMs: 5000 },
  asset: { attempts: 3, delayMs: 3000 },
};

/** Same-origin script and stylesheet references a page's HTML loads. */
export function htmlAssets(html, limit = 4) {
  const found = [
    ...html.matchAll(/(?:src|href)="(\/[^"?#]+\.(?:js|css))"/g),
  ].map((m) => m[1]);
  return [...new Set(found)].slice(0, limit);
}

export function compareProbe(candidate, serving) {
  if (candidate.status >= 500) return `candidate ${candidate.status}`;
  if (candidate.status !== serving.status)
    return `status ${candidate.status} differs from serving ${serving.status}`;
  if ((candidate.location ?? '') !== (serving.location ?? ''))
    return `redirect ${candidate.location} differs from serving ${serving.location}`;
  return undefined;
}

export function buildCommit(body) {
  try {
    const info = JSON.parse(body);
    return info.commitHash ?? info.commit ?? null;
  } catch {
    return null;
  }
}

/**
 * File names of the sealed build's static assets, or null when the build
 * carries none. Names, not paths: a Worker may serve an asset under a
 * different prefix than its sealed path. Content-hashed names stay unique.
 */
export function sealedAssetNames(outDir) {
  const root = path.join(outDir, SEALED_ASSETS_DIR);
  if (!existsSync(root)) return null;
  const names = new Set();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile()) names.add(entry.name);
  return names;
}

/**
 * Referenced assets that the sealed build does not contain. Cloudflare's
 * own `/cdn-cgi/` scripts are injected at the edge and never sealed.
 */
export function foreignAssets(assets, sealed) {
  if (!sealed) return [];
  return assets.filter(
    (asset) =>
      !asset.startsWith('/cdn-cgi/') && !sealed.has(path.posix.basename(asset))
  );
}

/**
 * Deadline-bound reads and pauses. `get` receives the deadline so its own
 * retries and request timeouts stay inside it; a pause that would cross the
 * deadline stops the smoke at once.
 */
function bounded({ get, sleep, deadlineAt, now }) {
  const expired = (what) =>
    new SmokeDeadlineError(`smoke deadline exceeded ${what}`);
  return {
    get(url, override = null) {
      if (now() >= deadlineAt) throw expired(`before reading ${url}`);
      return get(url, override, { deadlineAt, now });
    },
    async sleep(ms) {
      if (now() + ms >= deadlineAt) throw expired(`waiting ${ms} ms`);
      await sleep(ms);
    },
  };
}

/** Wait until `streak` consecutive override reads report the candidate. */
async function stableReach({
  get,
  url,
  override,
  sha,
  version,
  sleep,
  timing,
}) {
  let streak = 0;
  let best = 0;
  for (let attempt = 1; attempt <= timing.attempts; attempt += 1) {
    const info = await get(url, override);
    if (buildCommit(info.body) === sha) {
      streak += 1;
      best = Math.max(best, streak);
      if (streak >= timing.streak) return info.body;
    } else streak = 0;
    if (attempt < timing.attempts)
      await sleep(streak ? timing.hitMs : timing.missMs);
  }
  throw new Error(
    `override does not reach ${version} yet` +
      (best ? ` (best ${best} of ${timing.streak} consecutive reads)` : '')
  );
}

/**
 * Re-probe an override page until it references only sealed assets.
 * `rejected` counts the outside-the-seal assets of the first rejected read.
 */
async function candidatePage({ get, url, override, sealed, sleep, timing }) {
  let rejected = 0;
  for (let attempt = 1; ; attempt += 1) {
    const page = await get(url, override);
    const foreign = foreignAssets(htmlAssets(page.body, Infinity), sealed);
    if (!foreign.length || attempt >= timing.attempts)
      return { page, foreign, rejected, attempts: attempt };
    rejected ||= foreign.length;
    await sleep(timing.delayMs);
  }
}

async function assetStatus({ get, url, override, sleep, timing }) {
  for (let attempt = 1; ; attempt += 1) {
    const { status } = await get(url, override);
    if (status === 200 || attempt >= timing.attempts)
      return { status, attempts: attempt };
    await sleep(timing.delayMs);
  }
}

/**
 * Smoke the staged candidate through the override header. Returns the raw
 * candidate build-info body, the failures, and the re-probes the edge needed.
 * Throws when the override never reaches the candidate steadily, and a
 * SmokeDeadlineError once `deadlineAt` passes.
 */
export async function smokeCandidate({
  origins,
  probes,
  sha,
  version,
  override,
  get: rawGet,
  sleep: rawSleep,
  sealed = null,
  timing = SMOKE_TIMING,
  deadlineAt = Infinity,
  now = Date.now,
}) {
  const { get, sleep } = bounded({
    get: rawGet,
    sleep: rawSleep,
    deadlineAt,
    now,
  });
  const buildIdentity = await stableReach({
    get,
    url: `${origins[0]}/api/build-info`,
    override,
    sha,
    version,
    sleep,
    timing: timing.reach,
  });
  const failures = [];
  const reprobes = [];
  for (const origin of origins) {
    const info = await get(`${origin}/api/build-info`, override);
    if (buildCommit(info.body) !== sha)
      failures.push(`${origin} build-info is not ${sha}`);
    for (const route of probes) {
      const target = `${origin}${route}`;
      const { page, foreign, rejected, attempts } = await candidatePage({
        get,
        url: target,
        override,
        sealed,
        sleep,
        timing: timing.page,
      });
      if (attempts > 1)
        reprobes.push({ page: target, attempts, foreign: rejected });
      const difference = compareProbe(page, await get(target));
      if (difference) failures.push(`${target}: ${difference}`);
      if (foreign.length) {
        // Inferred from asset names: the page is not the candidate's.
        const names = foreign.slice(0, 4).map((a) => path.posix.basename(a));
        failures.push(
          `${target}: ${foreign.length} assets outside the sealed build ` +
            `after ${attempts} reads (${names.join(', ')})`
        );
        continue;
      }
      for (const asset of htmlAssets(page.body)) {
        const isSealed = Boolean(sealed?.has(path.posix.basename(asset)));
        const checked = await assetStatus({
          get,
          url: `${new URL(origin).origin}${asset}`,
          override,
          sleep,
          timing: isSealed ? timing.asset : { ...timing.asset, attempts: 1 },
        });
        if (checked.attempts > 1)
          reprobes.push({ asset, attempts: checked.attempts });
        if (checked.status !== 200)
          failures.push(`${asset}: ${checked.status}`);
      }
    }
  }
  return { buildIdentity, failures, reprobes };
}
