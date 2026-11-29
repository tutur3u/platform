import { z } from 'zod';
import { CLI_EXIT, CliError } from '../cli-contracts';
import { redactSecrets } from '../credential-store';

export const CF_ORIGIN = 'https://api.cloudflare.com';
const ACCOUNT_PREFIX = '/client/v4/accounts';
const QUERY_PATH = '/workers/observability/telemetry/query';
export const CF_ID = /^[a-f0-9]{32}$/iu;
const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

const OPEN_TAIL_PATH =
  /^\/workers\/scripts\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/tails$/u;
const CLOSE_TAIL_PATH =
  /^\/workers\/scripts\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/tails\/([A-Fa-f0-9]{32})$/u;

// Build from a raw path so URL normalization cannot expand the allowlist.
export function workersObservationUrl(
  accountId: string,
  method: string,
  path: string,
  openedTail?: { script: string; id: string }
): URL {
  const close = CLOSE_TAIL_PATH.exec(path);
  if (
    !CF_ID.test(accountId) ||
    !(
      (method === 'POST' &&
        (path === QUERY_PATH || OPEN_TAIL_PATH.test(path))) ||
      (method === 'DELETE' &&
        close &&
        openedTail &&
        close[1] === openedTail.script &&
        close[2] === openedTail.id)
    )
  ) {
    throw new CliError({
      code: 'INFRA_READ_ONLY',
      exitCode: CLI_EXIT.policy,
      message:
        'Cloudflare request is outside the Workers observation allowlist.',
    });
  }
  return new URL(`${ACCOUNT_PREFIX}/${accountId}${path}`, CF_ORIGIN);
}

export type WorkerEvent = Record<string, unknown>;

const eventSchema = z.record(z.string(), z.unknown());
const queryResult = z.object({
  events: z.object({ events: z.array(eventSchema).optional() }),
});
const successEnvelope = z.object({ success: z.literal(true) });
const envelope = successEnvelope.extend({ result: z.unknown() });
const tailRecord = z.object({
  id: z.string().regex(CF_ID),
  url: z.unknown().optional(),
});
const sensitiveName =
  /(?:^|[.\s_-])(?:headers?|authorization|proxy[-_]authorization|set[-_]cookie|cookies?|x[-_]api[-_]key|x[-_]auth[-_](?:key|token|user[-_]service[-_]key)|cf[-_]access[-_]jwt[-_]assertion|(?:access[-_]?|refresh[-_]?)token|password|secret|api[-_]?key)(?:$|[.\s_-])/iu;
const inlineCredential =
  /\b(?:authorization|set-cookie|cookie|x-api-key|x-auth-(?:key|token)|cf-access-jwt-assertion|(?:access[-_]?|refresh[-_]?)token|password|secret|api[-_]?key)\s*["']?\s*[:=]|\b(?:bearer|basic)\s+[a-z0-9_.~+/=-]{6,}|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/iu;

function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === 'string') {
    return inlineCredential.test(value)
      ? '[REDACTED]'
      : redactSecrets(value, secrets);
  }
  if (Array.isArray(value)) {
    if (typeof value[0] === 'string' && sensitiveName.test(value[0].trim())) {
      return [redactSecrets(value[0], secrets), null];
    }
    return value.map((item) => redactValue(item, secrets));
  }
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      redactSecrets(key, secrets),
      sensitiveName.test(key) ? null : redactValue(item, secrets),
    ])
  );
}

function invalidResponse() {
  return new CliError({
    code: 'INFRA_INVALID_RESPONSE',
    exitCode: CLI_EXIT.unavailable,
    message: 'Cloudflare returned an unexpected Workers observation response.',
  });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw invalidResponse();
  return result.data;
}

function workerSegment(script: string): string {
  if (!SCRIPT_NAME.test(script)) {
    throw new CliError({
      code: 'INVALID_INFRA_TARGET',
      message: 'Invalid Worker script name.',
    });
  }
  return encodeURIComponent(script);
}

export interface WorkersLogQuery {
  minutes: number;
  limit: number;
  now: Date;
  outcome?: string;
  status?: number;
  search?: string;
}

interface WorkersApiOptions {
  accountId?: string;
  fetch: typeof globalThis.fetch;
  getToken: () => Promise<string>;
  assertSafeText: (text: string) => void;
}

function filter(key: string, value: string | number) {
  return { key, operation: 'eq', type: typeof value, value };
}

export function createWorkersApi(options: WorkersApiOptions) {
  async function request(
    method: 'POST' | 'DELETE',
    path: string,
    token: string,
    optionsForRequest: {
      body?: object;
      signal?: AbortSignal;
      openedTail?: { script: string; id: string };
    } = {}
  ): Promise<unknown> {
    if (!options.accountId) {
      throw new CliError({
        code: 'INFRA_CF_ACCOUNT_REQUIRED',
        message: 'Set TTR_INFRA_CF_ACCOUNT_ID for Workers observation.',
      });
    }
    const { body, signal, openedTail } = optionsForRequest;
    const target = workersObservationUrl(
      options.accountId,
      method,
      path,
      openedTail
    );
    const serialized = body && JSON.stringify(body);
    options.assertSafeText(target.href);
    if (serialized) options.assertSafeText(serialized);
    const timeout = AbortSignal.timeout(10_000);
    let response: Response;
    try {
      response = await options.fetch(target, {
        method,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          ...(serialized && { 'Content-Type': 'application/json' }),
        },
        body: serialized,
      });
    } catch {
      throw new CliError({
        code: 'INFRA_HTTP_UNAVAILABLE',
        exitCode: CLI_EXIT.unavailable,
        message: 'Cloudflare Workers observation request failed or timed out.',
      });
    }
    if (method === 'DELETE' && [204, 404].includes(response.status)) return;
    if (!response.ok) {
      throw new CliError({
        code: 'INFRA_HTTP_ERROR',
        exitCode: [401, 403].includes(response.status)
          ? CLI_EXIT.auth
          : response.status === 404
            ? CLI_EXIT.notFound
            : CLI_EXIT.unavailable,
        message: `Cloudflare Workers observation request failed with HTTP ${response.status}.`,
      });
    }
    const json: unknown = await response.json().catch(() => {
      throw invalidResponse();
    });
    if (method === 'DELETE') {
      parse(successEnvelope, json);
      return;
    }
    return parse(envelope, json).result;
  }

  async function closeTail(
    path: string,
    openedTail: { script: string; id: string },
    token: string
  ) {
    try {
      await request(
        'DELETE',
        `${path}/${encodeURIComponent(openedTail.id)}`,
        token,
        { openedTail }
      );
    } catch (error) {
      throw new CliError({
        code: 'INFRA_TAIL_CLEANUP_FAILED',
        exitCode:
          error instanceof CliError ? error.exitCode : CLI_EXIT.unavailable,
        message: 'Cloudflare tail cleanup could not be confirmed.',
        hint: error instanceof CliError ? error.message : undefined,
      });
    }
  }

  function sanitize(event: WorkerEvent, ...secrets: string[]): WorkerEvent {
    const sanitized = redactValue(event, secrets) as WorkerEvent;
    options.assertSafeText(JSON.stringify(sanitized));
    return sanitized;
  }

  return {
    async query(script: string, query: WorkersLogQuery, signal?: AbortSignal) {
      const { now, minutes, limit, outcome, search, status } = query;
      const filters = [filter('$workers.scriptName', workerSegment(script))];
      if (outcome) filters.push(filter('$workers.outcome', outcome));
      if (status !== undefined)
        filters.push(filter('$metadata.statusCode', status));
      const to = now.getTime();
      const token = await options.getToken();
      const result = parse(
        queryResult,
        await request('POST', QUERY_PATH, token, {
          signal,
          body: {
            queryId: 'ttr-workers-logs',
            dry: true,
            view: 'events',
            limit,
            timeframe: { from: to - minutes * 60_000, to },
            parameters: {
              datasets: ['cloudflare-workers'],
              filterCombination: 'and',
              filters,
              ...(search && { needle: { value: search, isRegex: false } }),
            },
          },
        })
      );
      return (result.events.events ?? [])
        .slice(0, limit)
        .map((event) => sanitize(event, token));
    },
    async withTail(
      scriptName: string,
      signal: AbortSignal,
      capture: (
        url: unknown,
        redact: (event: WorkerEvent) => WorkerEvent
      ) => Promise<number>
    ) {
      const script = workerSegment(scriptName);
      const path = `/workers/scripts/${script}/tails`;
      const token = await options.getToken();
      if (signal.aborted) return 0;

      // Once sent, allow the bounded create request to return its cleanup ID.
      const tail = parse(
        tailRecord,
        await request('POST', path, token, { body: { filters: [] } })
      );
      const openedTail = { script, id: tail.id };
      try {
        const tailUrl = typeof tail.url === 'string' ? tail.url : undefined;
        if (tailUrl) options.assertSafeText(tailUrl);
        return await capture(tailUrl, (event) =>
          sanitize(event, token, ...(tailUrl ? [tailUrl] : []))
        );
      } finally {
        await closeTail(path, openedTail, token);
      }
    },
  };
}
