// 0% override smoke for serving-worker publication (serving-workers.mjs).
//
// A deployment write reaches the edge machine by machine. Until a machine
// knows the staged deployment it ignores the version-override header and
// answers with the serving version, so the status of an override response
// says nothing about which version produced it. The smoke therefore accepts
// a response only when it proves its origin:
// - every accepted build-info, page and asset response must carry
//   `x-tuturuuu-worker-version: <worker>@<candidate version id>`, the identity
//   serving-worker-stamp.mjs builds into the candidate; anything else is
//   re-read inside the window and then fails, so a 200 from a lagging machine
//   or from another Worker at the same commit never passes;
// - every sealed script and stylesheet the pages reference is fetched, up to
//   MAX_ASSET_CHECKS distinct URLs per origin, beyond which the smoke fails;
// - every script and stylesheet an accepted page references must also be a
//   file of the sealed build output, except Cloudflare's injected
//   challenge-platform and scripts paths when the seal holds nothing there;
// - the override must report the candidate on consecutive reads first;
// - a smoke without a sealed build output refuses;
// - every read, request timeout and pause stays inside the stage window
//   (serving-workers-deadline.mjs), so the caller always reaches recovery.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { assetProbeUrl } from './serving-worker-assets.mjs';
import { BUILD_STAMP_HEADER } from './serving-worker-stamp.mjs';
import { boundedSleep, checkWindow } from './serving-workers-deadline.mjs';

/** Where void-cf-output.mjs writes the static assets of a sealed build. */
export const SEALED_ASSETS_DIR = '.cloudflare/output/v1/workers/default/assets';

/** URL prefixes Cloudflare injects into pages; never sealed by an app. */
export const CLOUDFLARE_INJECTED = [
  '/cdn-cgi/challenge-platform/',
  '/cdn-cgi/scripts/',
];

export const SMOKE_TIMING = {
  reach: { streak: 3, attempts: 18, missMs: 5000, hitMs: 1000 },
  page: { attempts: 6, delayMs: 5000 },
  asset: { attempts: 3, laggingAttempts: 12, delayMs: 3000 },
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

/**
 * Compare a candidate probe with a declared transition (an app's
 * `expectedProbes` entry) instead of the serving version. The candidate must
 * answer exactly the declared `status` and `location`. With `fromStatus`, the
 * serving version must still answer that status or already answer the
 * declared response, so the entry only covers the transition it names.
 */
export function compareTransition(candidate, expected, serving) {
  const difference = compareProbe(candidate, expected);
  if (difference || expected.fromStatus === undefined) return difference;
  if (serving.status === expected.fromStatus) return undefined;
  if (compareProbe(serving, expected) === undefined) return undefined;
  const answer = (status, location) =>
    location ? `${status} to ${location}` : `${status}`;
  return `serving ${answer(serving.status, serving.location)} is neither the declared ${expected.fromStatus} nor ${answer(expected.status, expected.location)}`;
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
 * The sealed build's static assets as file names and asset-root paths, or
 * null when the build carries none. Names match an asset a Worker serves
 * under another prefix; content-hashed names stay unique.
 */
export function sealedAssets(outDir) {
  const root = path.join(outDir, SEALED_ASSETS_DIR);
  if (!existsSync(root)) return null;
  const names = new Set();
  const paths = new Set();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  }))
    if (entry.isFile()) {
      names.add(entry.name);
      const full = path.join(entry.parentPath ?? entry.path, entry.name);
      paths.add(`/${path.relative(root, full).split(path.sep).join('/')}`);
    }
  return { names, paths };
}

/** Distinct asset URLs the smoke fetches per origin before it fails as too many. */
export const MAX_ASSET_CHECKS = 120;

/** Throw unless `outDir` was converted with the build stamp for `worker`. */
export function assertStampedBuild(outDir, sha, worker) {
  const file = path.join(outDir, 'void-cf-receipt.json');
  const stamp = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8')).buildStamp
    : null;
  if (
    stamp?.header !== BUILD_STAMP_HEADER ||
    stamp.commit !== sha ||
    stamp.worker !== worker ||
    !stamp.binding
  )
    throw new Error(
      `refusing: the build output is not stamped with ${BUILD_STAMP_HEADER} for ${worker} at ${sha}`
    );
}

/** A Cloudflare-injected path that the sealed build does not occupy. */
export function cloudflareInjected(asset, sealed) {
  return (
    CLOUDFLARE_INJECTED.some((prefix) => asset.startsWith(prefix)) &&
    !sealed.paths.has(asset)
  );
}

/** Referenced assets that the sealed build does not contain. */
export function foreignAssets(assets, sealed) {
  return assets.filter(
    (asset) =>
      !cloudflareInjected(asset, sealed) &&
      !sealed.names.has(path.posix.basename(asset))
  );
}

const fromCandidate = (response, stamp) => response.build === stamp;
const identity = (response) =>
  `${BUILD_STAMP_HEADER}: ${response.build ?? 'missing'}`;

/** Wait until `streak` consecutive override reads prove the candidate. */
async function stableReach({
  get,
  url,
  override,
  sha,
  stamp,
  version,
  sleep,
  timing,
}) {
  let streak = 0;
  let best = 0;
  for (let attempt = 1; attempt <= timing.attempts; attempt += 1) {
    const info = await get(url, override);
    if (buildCommit(info.body) === sha && fromCandidate(info, stamp)) {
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
 * Re-read an origin's override build-info while a lagging machine still
 * answers as the serving version. Any other answer settles at once: the
 * candidate at the wrong commit, or a version that is neither, fails
 * without a re-read.
 */
async function candidateBuildInfo({
  get,
  url,
  override,
  sha,
  stamp,
  servingStamp,
  sleep,
  timing,
}) {
  for (let attempt = 1; ; attempt += 1) {
    const info = await get(url, override);
    const ok = buildCommit(info.body) === sha && fromCandidate(info, stamp);
    const lagging =
      Boolean(servingStamp) &&
      servingStamp !== stamp &&
      info.build === servingStamp;
    if (ok || !lagging || attempt >= timing.attempts)
      return { info, ok, attempts: attempt };
    await sleep(timing.delayMs);
  }
}

/** Re-read an override page until it proves the candidate and the seal. */
async function candidatePage({
  get,
  url,
  override,
  stamp,
  sealed,
  sleep,
  timing,
}) {
  let rejected = 0;
  for (let attempt = 1; ; attempt += 1) {
    const page = await get(url, override);
    const foreign = foreignAssets(htmlAssets(page.body, Infinity), sealed);
    const ok = fromCandidate(page, stamp) && !foreign.length;
    if (ok || attempt >= timing.attempts)
      return { page, foreign, ok, rejected, attempts: attempt };
    rejected += 1;
    await sleep(timing.delayMs);
  }
}

/**
 * Re-read an asset until it answers 200 from the candidate. A machine that
 * still answers as the serving version gets the longer `laggingAttempts`
 * bound; any other wrong answer fails after `attempts` reads.
 */
async function candidateAsset({
  get,
  url,
  override,
  stamp,
  servingStamp,
  sleep,
  timing,
  isolate,
}) {
  for (let attempt = 1; ; attempt += 1) {
    const asset = await get(
      isolate ? assetProbeUrl(url, stamp, 'staged', attempt) : url,
      override
    );
    const ok = asset.status === 200 && fromCandidate(asset, stamp);
    const lagging =
      Boolean(servingStamp) &&
      servingStamp !== stamp &&
      asset.build === servingStamp;
    const bound = lagging
      ? (timing.laggingAttempts ?? timing.attempts)
      : timing.attempts;
    if (ok || attempt >= bound) return { asset, ok, attempts: attempt };
    await sleep(timing.delayMs);
  }
}

function pageFailure(target, { page, foreign, attempts }, stamp) {
  if (!fromCandidate(page, stamp))
    return `${target}: not served by the candidate after ${attempts} reads (${identity(page)})`;
  const names = foreign.slice(0, 4).map((a) => path.posix.basename(a));
  return (
    `${target}: ${foreign.length} assets outside the sealed build ` +
    `after ${attempts} reads (${names.join(', ')})`
  );
}

/**
 * Smoke the staged candidate through the override header. `stamp` is the
 * `<worker>@<version>` identity every accepted response must carry;
 * `servingStamp` is the serving version's: the only stale build-info answer
 * that is re-read rather than failed at once, and the one asset answer that
 * is re-read for longer. Returns
 * the raw candidate build-info body, the failures, and the re-reads the edge
 * needed. Throws when there is no seal, when the override never reaches the
 * candidate steadily, and a DeadlineError once the window closes.
 */
export async function smokeCandidate({
  origins,
  probes,
  candidateProbes = [],
  expectedProbes,
  sha,
  version,
  stamp,
  servingStamp = null,
  override,
  get: rawGet,
  sleep: rawSleep,
  sealed,
  timing = SMOKE_TIMING,
  limits,
  maxAssets = MAX_ASSET_CHECKS,
  queueAsset,
}) {
  if (!sealed)
    throw new Error('refusing: no sealed build output to attribute the smoke');
  if (!stamp) throw new Error('refusing: no candidate identity to match');
  const get = (url, header = null) => {
    checkWindow(limits, `before reading ${url}`);
    return rawGet(url, header, limits);
  };
  const sleep = boundedSleep(rawSleep, limits);
  const buildIdentity = await stableReach({
    get,
    url: `${origins[0]}/api/build-info`,
    override,
    sha,
    stamp,
    version,
    sleep,
    timing: timing.reach,
  });
  const failures = [];
  const reprobes = [];
  for (const origin of origins) {
    // Every distinct sealed asset URL this origin's pages reference, fetched
    // once; the bound applies per origin, so an app served on two origins
    // checks every asset on both.
    const checked = new Set();
    const buildInfoUrl = `${origin}/api/build-info`;
    const { info, ok, attempts } = await candidateBuildInfo({
      get,
      url: buildInfoUrl,
      override,
      sha,
      stamp,
      servingStamp,
      sleep,
      timing: timing.page,
    });
    if (attempts > 1) reprobes.push({ page: buildInfoUrl, attempts });
    if (!ok)
      failures.push(`${origin} build-info is not ${sha} (${identity(info)})`);
    for (const route of probes) {
      const target = `${origin}${route}`;
      const read = await candidatePage({
        get,
        url: target,
        override,
        stamp,
        sealed,
        sleep,
        timing: timing.page,
      });
      if (read.attempts > 1)
        reprobes.push({ page: target, attempts: read.attempts });
      const expected =
        expectedProbes && Object.hasOwn(expectedProbes, route)
          ? expectedProbes[route]
          : null;
      const difference = expected
        ? compareTransition(
            read.page,
            expected,
            expected.fromStatus === undefined ? null : await get(target)
          )
        : compareProbe(read.page, await get(target));
      if (difference) failures.push(`${target}: ${difference}`);
      if (!read.ok) {
        failures.push(pageFailure(target, read, stamp));
        continue;
      }
      for (const asset of htmlAssets(read.page.body, Infinity)) {
        if (cloudflareInjected(asset, sealed)) continue;
        const url = `${new URL(origin).origin}${asset}`;
        if (checked.has(url)) continue;
        if (checked.size >= maxAssets) {
          failures.push(
            `${target}: more than ${maxAssets} distinct assets to check`
          );
          break;
        }
        checked.add(url);
        if (queueAsset?.(url)) continue;
        const result = await candidateAsset({
          get,
          url,
          override,
          stamp,
          servingStamp,
          sleep,
          timing: timing.asset,
          isolate: Boolean(queueAsset),
        });
        if (result.attempts > 1)
          reprobes.push({ asset, attempts: result.attempts });
        if (result.ok) continue;
        failures.push(
          result.asset.status === 200
            ? `${asset}: 200 not from the candidate (${identity(result.asset)})`
            : `${asset}: ${result.asset.status}`
        );
      }
    }
    for (const check of candidateProbes) {
      const target = `${origin}${check.path}`;
      let response;
      for (let attempt = 1; ; attempt += 1) {
        response = await get(target, override);
        const transient =
          fromCandidate(response, stamp) &&
          response.status !== check.expectStatus &&
          [502, 503, 504].includes(response.status) &&
          attempt < timing.asset.attempts;
        if (
          (fromCandidate(response, stamp) && !transient) ||
          attempt >= timing.page.attempts
        ) {
          if (attempt > 1) reprobes.push({ page: target, attempts: attempt });
          break;
        }
        await sleep(transient ? timing.asset.delayMs : timing.page.delayMs);
      }
      if (!fromCandidate(response, stamp)) {
        failures.push(
          `${target}: not served by the candidate (${identity(response)})`
        );
        continue;
      }
      if (response.status !== check.expectStatus) {
        failures.push(
          `${target}: candidate status ${response.status}, expected ${check.expectStatus}`
        );
        continue;
      }
      if (check.expectJson) {
        let parsed = null;
        try {
          parsed = JSON.parse(response.body);
        } catch {
          parsed = null;
        }
        for (const [key, expected] of Object.entries(check.expectJson)) {
          if (!parsed || parsed[key] !== expected) {
            failures.push(
              `${target}: expected ${key}=${JSON.stringify(expected)}, got ${JSON.stringify(parsed?.[key])}`
            );
          }
        }
      }
    }
  }
  return { buildIdentity, failures, reprobes };
}
