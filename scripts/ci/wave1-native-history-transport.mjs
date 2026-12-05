import { setTimeout as delay } from 'node:timers/promises';
import { PublicationHistoryBudgetError } from './wave1-native-history-outcomes.mjs';

export const historyConcurrency = 6;
export const githubRestFloor = 100;
export const maxSecondaryBackoffMs = 75_000;
const secondaryFallbackMs = 60_000;
const secondaryNoticeBytes = 8_192;

const pause = (ms, signal) => delay(ms, undefined, { signal });

async function isSecondary403(response) {
  const reader = response.body?.getReader();
  if (!reader) return false;
  const decoder = new TextDecoder();
  let size = 0;
  let sample = '';
  try {
    while (size < secondaryNoticeBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      sample += decoder.decode(value.subarray(0, secondaryNoticeBytes - size), {
        stream: true,
      });
      size += value.byteLength;
    }
    return /secondary rate limit|abuse detection/u.test(sample.toLowerCase());
  } finally {
    await reader.cancel();
  }
}

function retryDelay(header, attempt) {
  if (header === null) return secondaryFallbackMs * 2 ** (attempt - 1);
  if (/^(0|[1-9]\d*)$/u.test(header)) return Number(header) * 1_000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(date - Date.now(), 0) : Infinity;
}

export class GitHubSecondaryRateLimit extends Error {
  constructor(url) {
    super('GitHub requested rate-limit backoff');
    Object.defineProperty(this, 'readUrl', { value: url });
  }
}

/** One lease covers the response body as well as response headers. */
export function historyTransport({ fetcher = fetch, cap, sleep = pause }) {
  let active = 0;
  let stopped;
  let cooldown;
  const queue = [];

  function admit() {
    if (stopped || cap.aborted) {
      for (const { reject } of queue.splice(0)) reject(stopped ?? cap.reason);
      return;
    }
    if (cooldown) return;
    while (queue.length && active < historyConcurrency) {
      active += 1;
      queue.shift().resolve();
    }
  }

  const onAbort = () => admit();
  cap.addEventListener('abort', onAbort, { once: true });

  function stop(kind, limit, url) {
    stopped ??= new PublicationHistoryBudgetError(kind, limit, url);
    admit();
    return stopped;
  }

  function defer(ms, url) {
    const wait = Promise.all([cooldown, sleep(ms, cap)]);
    cooldown = wait;
    // All queued reads share the delay, including reads on another run.
    void wait.then(
      () => {
        if (cooldown === wait) cooldown = undefined;
        admit();
      },
      () => stop('github-secondary-rate-limit', maxSecondaryBackoffMs, url)
    );
  }

  return {
    async run(operation, attempt = 1) {
      await new Promise((resolve, reject) => {
        queue.push({ resolve, reject });
        admit();
      });
      try {
        if (stopped) throw stopped;
        cap.throwIfAborted();
        return await operation(async (url, options) => {
          const response = await fetcher(url, options);
          if (new URL(url).hostname !== 'api.github.com') return response;

          const remaining = response.headers.get('x-ratelimit-remaining');
          if (
            remaining !== null &&
            /^\d+$/u.test(remaining) &&
            Number(remaining) < githubRestFloor
          ) {
            const error = stop('github-rest-remaining', githubRestFloor, url);
            await response.body?.cancel();
            throw error;
          }
          const retryAfter = response.headers.get('retry-after');
          const limited =
            response.status === 429 ||
            ([403, 503].includes(response.status) && retryAfter !== null) ||
            (response.status === 403 && (await isSecondary403(response)));
          if (!limited) return response;

          const ms = retryDelay(retryAfter, attempt);
          if (ms > maxSecondaryBackoffMs) {
            const error = stop(
              'github-secondary-rate-limit',
              maxSecondaryBackoffMs,
              url
            );
            if (!response.bodyUsed) await response.body?.cancel();
            throw error;
          }
          defer(ms, url);
          if (!response.bodyUsed) await response.body?.cancel();
          throw new GitHubSecondaryRateLimit(url);
        });
      } finally {
        active -= 1;
        admit();
      }
    },
    stopRetrying: (url) =>
      stop('github-secondary-rate-limit', maxSecondaryBackoffMs, url),
    requireBudget() {
      if (stopped) throw stopped;
    },
    close: () => cap.removeEventListener('abort', onAbort),
  };
}
