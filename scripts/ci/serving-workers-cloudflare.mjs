// Cloudflare API calls and public reads for serving-worker publication.
// Every call accepts an optional window (serving-workers-deadline.mjs) that
// caps its request timeout and retry pauses, and refuses a response that
// arrives after the window closed.
import { BUILD_STAMP_HEADER } from './serving-worker-stamp.mjs';
import {
  afterResponse,
  boundedSleep,
  checkWindow,
  DeadlineError,
  requestTimeout,
} from './serving-workers-deadline.mjs';
import { pinnedUpload } from './pinned-secret-lineage.mjs';
import {
  originListingRoute,
  originMessage,
} from './serving-workers-secret-origin.mjs';

export function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Bounded retries; a closed window is never retried. */
export async function withRetry(
  task,
  { attempts = 3, delayMs = 2000, sleep = wait, linear = false } = {}
) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (error instanceof DeadlineError) throw error;
      last = error;
      if (attempt < attempts)
        await sleep(linear ? delayMs : delayMs * 2 ** (attempt - 1));
    }
  }
  throw last;
}

/**
 * Run one request with a timeout capped by the window. A timeout that the
 * window shortened, or any failure after the window closed, is a
 * DeadlineError; a response read after the window closed is refused.
 */
async function windowed(limits, what, capMs, request) {
  const timeoutMs = requestTimeout(limits, capMs, what);
  try {
    const result = await request(AbortSignal.timeout(timeoutMs));
    afterResponse(limits, what);
    return result;
  } catch (error) {
    if (error instanceof DeadlineError) throw error;
    if (limits && error?.name === 'TimeoutError' && timeoutMs < capMs)
      throw new DeadlineError(limits.phase, `while reading ${what}`);
    checkWindow(limits, `while reading ${what}`);
    throw error;
  }
}

export function createCloudflare(
  env,
  fetchImpl,
  sleep,
  singleWrite,
  { onRead } = {}
) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts`;
  // `onResult` sees a successful result before the window check, so a write
  // response that arrives after the window closed is still recorded;
  // `onFailure` sees every failed attempt, including retried ones.
  const call = (
    route,
    init = {},
    { fresh = false, limits, onResult, onFailure } = {}
  ) =>
    withRetry(
      () =>
        windowed(limits, route, fresh ? 3_000 : 30_000, async (signal) => {
          const response = await fetchImpl(`${base}/${route}`, {
            ...init,
            signal,
            ...(fresh && { cache: 'no-store', redirect: 'error' }),
            headers: {
              authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
              'content-type': 'application/json',
            },
          });
          if (response.status === 429 || response.status >= 500)
            throw new Error(`Cloudflare ${response.status}`);
          const body = await response.json();
          if (!body.success)
            throw Object.assign(
              new Error(`Cloudflare ${route}: request rejected`),
              { rejected: true }
            );
          onResult?.(body.result);
          return body.result;
        }).catch((error) => {
          onFailure?.(error);
          throw error;
        }),
      {
        attempts:
          fresh || (singleWrite && init.method === 'POST') ? 1 : undefined,
        sleep: boundedSleep(sleep, limits, route),
      }
    );
  const deployment = async (worker, { fresh = false, limits } = {}) => {
    const [active] = [
      ...(await call(`${worker}/deployments`, {}, { fresh, limits }))
        .deployments,
    ].sort((a, b) => String(b.created_on).localeCompare(String(a.created_on)));
    const read = {
      id: active.id,
      versions: active.versions,
      message: active.annotations?.['workers/message'],
    };
    onRead?.(read);
    return read;
  };
  return {
    deployment,
    async latestVersion(worker) {
      const result = await call(`${worker}/versions`);
      return (result.items ?? result)[0]?.id ?? null;
    },
    /** The full version detail, bindings included (rollback-floor-guard.mjs). */
    async versionDetail(worker, version) {
      return call(`${worker}/versions/${version}`);
    },
    /**
     * The workers/message proving `version`'s origin as `app` at `live`: its
     * own, or the release behind GH-446 secret writes
     * (serving-workers-secret-origin.mjs).
     */
    async originMessage(worker, version, app, live) {
      return originMessage({
        version,
        app,
        live,
        readVersion: (id) => call(`${worker}/versions/${id}`),
        readListing: () => call(originListingRoute(worker)),
      });
    },
    /** `version`, or the pinned upload its recorded history proves. */
    async pinnedUpload(worker, version, baseline) {
      return pinnedUpload({
        version,
        baseline,
        readVersion: (id) => call(`${worker}/versions/${id}`),
        readListing: () => call(originListingRoute(worker)),
      });
    },
    async schedules(worker) {
      const result = await call(`${worker}/schedules`);
      return (result.schedules ?? []).map(({ cron }) => cron).sort();
    },
    /**
     * Write a deployment and wait for the listing to show it. A failure
     * before the provider returned an ID is marked `ambiguous` unless every
     * attempt was rejected by the provider: an attempt that timed out or
     * failed in transit may still have landed, whatever a retry answered.
     */
    async deploy(worker, versions, message, onWritten, limits) {
      let writtenId;
      let unanswered = false;
      const record = (result) => {
        if (typeof result?.id !== 'string' || !result.id || writtenId) return;
        writtenId = result.id;
        onWritten?.(result.id);
      };
      try {
        await call(
          `${worker}/deployments`,
          {
            method: 'POST',
            body: JSON.stringify({
              strategy: 'percentage',
              versions,
              annotations: { 'workers/message': message },
            }),
          },
          {
            limits,
            onResult: record,
            onFailure: (error) => {
              if (!error?.rejected) unanswered = true;
            },
          }
        );
      } catch (error) {
        if (!writtenId && (unanswered || !error.rejected)) {
          error.ambiguous = true;
          if (error.rejected) error.message += ' after an unanswered attempt';
        }
        throw error;
      }
      if (!writtenId)
        throw Object.assign(
          new Error('Cloudflare write returned no deployment ID'),
          { ambiguous: true }
        );
      const result = { id: writtenId };
      // Wait for the active listing to reflect the provider-returned write ID.
      return withRetry(
        async () => {
          const active = await deployment(worker, { limits });
          if (active.id !== result.id)
            throw new Error(
              `the written deployment ${result.id} is not the active one (${active.id})`
            );
          return active;
        },
        { attempts: 6, sleep: boundedSleep(sleep, limits) }
      );
    },
  };
}

/**
 * One public read, returning the status, redirect, body and the build stamp
 * (BUILD_STAMP_HEADER: `<worker>@<version id>`) of the version that answered.
 */
export function probe(url, override, fetchImpl, sleep, limits) {
  return withRetry(
    () =>
      windowed(limits, url, 15_000, async (signal) => {
        const headers = override
          ? { 'Cloudflare-Workers-Version-Overrides': override }
          : {};
        const response = await fetchImpl(url, {
          headers,
          redirect: 'manual',
          signal,
        });
        return {
          status: response.status,
          location: response.headers.get('location'),
          build: response.headers.get(BUILD_STAMP_HEADER),
          body: await response.text(),
        };
      }),
    { sleep: boundedSleep(sleep, limits, url) }
  );
}
