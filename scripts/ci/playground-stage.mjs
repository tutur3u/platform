// Single cutover from the existing production frontend through the staged
// gateway. No public hostname, legacy host or preview can substitute for it.
import { createHash } from 'node:crypto';
import { BUILD_STAMP_HEADER, stampValue } from './serving-worker-stamp.mjs';
import { checkWindow, requestTimeout } from './serving-workers-deadline.mjs';

const origin = 'https://tuturuuu.com/playground';
const worker = 'tuturuuu-playground';
const baseline = 'd8c37282-a5a8-43e6-92d0-cef6437b3aad';
const live = '0f854683b88886721b57e4c4b3f9d485e091e412';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const header = 'Cloudflare-Workers-Version-Overrides';

function identity(body) {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function requireBuild(info, sha, version) {
  const body = identity(info.body);
  if (
    info.status !== 200 ||
    body?.appName !== 'playground' ||
    body.platform !== 'cloudflare' ||
    body.commitHash !== sha ||
    body.commit !== sha ||
    info.build !== stampValue(worker, version)
  )
    throw new Error('Playground build identity mismatch');
}

function directive(headers, key, value) {
  return headers
    .get(key)
    ?.toLowerCase()
    .split(',')
    .some((part) => part.trim() === value);
}

export function playgroundStage({
  env,
  sha,
  config,
  guardPublisherWrites,
  fetchImpl,
  record,
}) {
  // The lease client, git, cf and upload gate must never inherit QA cookies.
  const staff = env.PLAYGROUND_QA_STAFF_COOKIE;
  const outside = env.PLAYGROUND_QA_NONSTAFF_COOKIE;
  delete env.PLAYGROUND_QA_STAFF_COOKIE;
  delete env.PLAYGROUND_QA_NONSTAFF_COOKIE;
  const gateway = env.PLAYGROUND_GATEWAY_VERSION;
  if (
    !guardPublisherWrites ||
    config.worker !== worker ||
    config.origins.length !== 1 ||
    config.origins[0] !== origin ||
    !uuid.test(gateway ?? '') ||
    env.PLAYGROUND_BASELINE_VERSION !== baseline ||
    env.PLAYGROUND_SOURCE_SHA !== sha ||
    sha === live ||
    ![staff, outside].every(
      (value) =>
        typeof value === 'string' &&
        /^[\x21-\x7e][\x20-\x7e]*=[\x21-\x7e]+$/u.test(value)
    ) ||
    outside === staff
  )
    throw new Error(
      'Playground requires a pinned gateway, baseline, source and distinct QA sessions'
    );
  const override = (target) =>
    'tuturuuu-gateway="' + gateway + '"' + (target ? ', ' + target : '');
  let control;
  // Single reads, no redirects. No private response bodies, cookies or
  // transport diagnostics cross into the publication receipt.
  async function read(url, headers, limits, consume) {
    const signal = AbortSignal.timeout(
      requestTimeout(limits, 5000, 'Playground read')
    );
    try {
      const response = await fetchImpl(url, {
        headers,
        signal,
        redirect: 'manual',
        cache: 'no-store',
      });
      try {
        return await consume(response);
      } finally {
        if (!response.bodyUsed) await response.body?.cancel();
        checkWindow(limits, 'after Playground read');
      }
    } catch {
      throw new Error('Playground verification failed');
    }
  }
  async function normal(limits) {
    const snapshot = await read(
      origin + '/api/build-info',
      {},
      limits,
      async (response) => {
        const body = await response.text();
        const info = identity(body);
        const stamp = response.headers.get(BUILD_STAMP_HEADER);
        if (
          response.status >= 500 ||
          response.status === 429 ||
          info?.appName === 'playground' ||
          stamp?.startsWith(worker + '@')
        )
          throw new Error('Unexpected normal response');
        return JSON.stringify([
          response.status,
          response.headers.get('location'),
          stamp,
          info?.appName,
          info?.commitHash,
          info?.commit,
          info?.commitHash
            ? null
            : createHash('sha256').update(body).digest('hex'),
        ]);
      }
    );
    control ??= snapshot;
    if (snapshot !== control)
      throw new Error('Playground normal traffic changed');
  }
  return {
    override,
    smokeGet(get, version) {
      return async (url, header, limits) => {
        const info = await get(url, header, limits);
        if (
          header &&
          url === origin + '/api/build-info' &&
          info.build === stampValue(worker, version)
        )
          requireBuild(info, sha, version);
        return info;
      };
    },
    async before(serving) {
      if (serving !== baseline)
        throw new Error('Playground baseline version mismatch');
      await normal();
    },
    async preimage(info) {
      requireBuild(info, live, baseline);
      await normal();
      record('playground-baseline', { gateway, baseline, live });
    },
    candidate(info, version) {
      requireBuild(info, sha, version);
    },
    async qa(version, limits) {
      const dual = override(worker + '="' + version + '"');
      for (const [cookie, expected] of [
        [null, 401],
        [outside, 403],
        [staff, 200],
      ]) {
        const headers = { [header]: dual, ...(cookie && { Cookie: cookie }) };
        await read(origin, headers, limits, (response) => {
          if (
            response.status !== expected ||
            response.headers.get(BUILD_STAMP_HEADER) !==
              stampValue(worker, version) ||
            !directive(response.headers, 'cache-control', 'no-store') ||
            (expected !== 200 &&
              !directive(response.headers, 'x-robots-tag', 'noindex')) ||
            (expected === 200 &&
              !/^text\/html(?:;|$)/iu.test(
                response.headers.get('content-type') ?? ''
              ))
          )
            throw new Error('Unexpected Playground access result');
        });
      }
      await normal(limits);
      record('playground-qa', {
        gateway,
        version,
        anonymous: 401,
        nonstaff: 403,
        staff: 200,
      });
    },
    async post() {
      await normal();
      record('playground-gateway-only-verified', { gateway });
    },
  };
}
