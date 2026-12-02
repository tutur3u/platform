import {
  type ActionRequest,
  type Delivery,
  type HallSnapshot,
  type HumanHold,
  parseHallSnapshot,
  readBoundedBody,
  signWebhook,
} from '@tuturuuu/edufest-ops';
import { withinDeadline } from '../deadline';
import { postPrivateRpc } from '../maintenance-rpc';
import type { ProcessorContext } from '../types';
import type { SentinelSettings } from './config';
import {
  hallUrl,
  OPS_ASSERTION_HEADER,
  opsAssertion,
  opsIdempotencyKey,
  opsNonce,
} from '@tuturuuu/edufest-ops';

// Network edges of the sentinel. Every call has its own short timeout inside
// the run deadline, never follows redirects, and reads a bounded body.

const CALL_TIMEOUT_MS = 4_000;
const MAX_HALL_BYTES = 64 * 1024;
const MAX_OPS_BYTES = 16 * 1024;
const MAX_CF_BYTES = 64 * 1024;
/** `source` on every Hall action; the Hall audits it as the reason. */
export const OPS_SOURCE = 'edufest-sentinel';
/** Kinds the Hall ops endpoint allowlists. */
export const HALL_KINDS: ReadonlySet<ActionRequest['kind']> = new Set([
  'shard.restart',
  'ratelimit.tighten',
  'killswitch.flip',
]);

type Ctx = Pick<
  ProcessorContext,
  'deadline' | 'env' | 'fetch' | 'now' | 'signal' | 'userAgent'
>;

function signal(context: Ctx) {
  const timeout = AbortSignal.timeout(
    Math.max(1, Math.min(CALL_TIMEOUT_MS, context.deadline - context.now()))
  );
  return context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
}

async function call(context: Ctx, url: URL | string, init: RequestInit) {
  return withinDeadline(context, () =>
    context.fetch(url, { ...init, redirect: 'manual', signal: signal(context) })
  );
}

async function settle(response: Response) {
  void response.body?.cancel().catch(() => undefined);
  return response.status >= 200 && response.status < 300;
}

/** One hall read; null when unreachable or malformed (fail closed). */
export async function readHall(
  context: Ctx,
  settings: SentinelSettings
): Promise<HallSnapshot | null> {
  try {
    const response = await call(
      context,
      hallUrl(settings.hall, '/api/obs/health'),
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${settings.obsToken}`,
          'User-Agent': context.userAgent,
        },
      }
    );
    if (
      response.status !== 200 ||
      !/^application\/json(?:\s*;|$)/iu.test(
        response.headers.get('content-type') ?? ''
      )
    ) {
      await settle(response);
      return null;
    }
    const body = await withinDeadline(context, () =>
      readBoundedBody(response, MAX_HALL_BYTES)
    );
    return body.kind === 'ok' ? parseHallSnapshot(JSON.parse(body.text)) : null;
  } catch {
    return null;
  }
}

function ownerDedupeKey(id: string) {
  const readable = id
    .toLowerCase()
    .replace(/[^a-z0-9:._-]+/gu, '-')
    .slice(0, 160);
  return `edufest-sentinel:${readable}`;
}

/**
 * Delivers one alert. `mira` and `whatsapp` go to the Mira desk webhook
 * (Mira's desk owns the WhatsApp provider call and its own caps); `owner`
 * goes through the deduplicated root operator alert.
 */
export async function deliver(
  context: Ctx,
  settings: SentinelSettings,
  delivery: Delivery
): Promise<boolean> {
  const { message, sink } = delivery;
  try {
    if (sink === 'owner') {
      if (!settings.ownerAlerts) return false;
      const sent = await postPrivateRpc(context, 'send_root_operator_alert', {
        p_kind: 'edufest.sentinel',
        p_dedupe_key: ownerDedupeKey(message.id),
        p_title: message.title.slice(0, 200),
        p_description: message.body.slice(0, 2000),
        p_data: {
          scenario: message.scenario ?? null,
          level: message.level,
          runbook: message.runbook ?? null,
        },
        p_permissions: ['view_infrastructure'],
        p_priority: message.level === 'critical' ? 'high' : 'medium',
      });
      return sent.kind === 'ok';
    }
    if (!settings.mira) return false;
    const timestamp = context.now();
    const body = JSON.stringify({
      v: 1,
      source: 'edufest-sentinel',
      channel: sink,
      message,
    });
    const response = await call(context, settings.mira.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `${sink}:${message.id}`.slice(0, 200),
        'User-Agent': context.userAgent,
        'X-Edufest-Timestamp': String(timestamp),
        'X-Edufest-Signature': await signWebhook(
          settings.mira.secret,
          timestamp,
          body
        ),
      },
      body,
    });
    return settle(response);
  } catch {
    return false;
  }
}

/**
 * Executes one action. Hall actions go to the Hall ops endpoint, signed
 * (see ops-auth.ts) with a stable idempotency key, and succeed only on
 * `{ ok: true }` echoing the id and kind. A rollback points 100% of the hall
 * Worker at the pinned last known good version, the same operation as
 * `wrangler rollback`.
 */
export async function execute(
  context: Ctx,
  settings: SentinelSettings,
  request: ActionRequest,
  dispatch: (send: () => Promise<Response>) => Promise<Response | null>
): Promise<boolean | null> {
  try {
    if (request.kind === 'worker.rollback') {
      const rollback = settings.rollback;
      const versionId = request.params.versionId;
      if (
        !rollback ||
        typeof versionId !== 'string' ||
        versionId !== settings.config.recovery.rollbackVersionId ||
        request.revert
      )
        return false;
      const url = `https://api.cloudflare.com/client/v4/accounts/${rollback.accountId}/workers/scripts/${rollback.script}/deployments`;
      const marker = `edufest-sentinel rollback ${request.id}`;
      if (request.confirmOnly) {
        const response = await dispatch(() =>
          call(context, url, {
            method: 'GET',
            headers: { Authorization: `Bearer ${rollback.token}` },
          })
        );
        if (!response) return null;
        if (response.status !== 200) {
          await settle(response);
          return false;
        }
        const body = await withinDeadline(context, () =>
          readBoundedBody(response, MAX_CF_BYTES)
        );
        if (body.kind !== 'ok') return false;
        const result = JSON.parse(body.text);
        return (
          result.success === true &&
          Array.isArray(result.result?.deployments) &&
          result.result.deployments.some(
            (item: {
              annotations?: Record<string, string>;
              versions?: { version_id: string; percentage: number }[];
            }) =>
              item.annotations?.['workers/message'] === marker &&
              item.versions?.length === 1 &&
              item.versions[0]?.version_id === versionId &&
              item.versions[0]?.percentage === 100
          )
        );
      }
      const response = await dispatch(() =>
        call(context, url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${rollback.token}`,
            'Content-Type': 'application/json',
            'User-Agent': context.userAgent,
          },
          body: JSON.stringify({
            strategy: 'percentage',
            versions: [{ version_id: versionId, percentage: 100 }],
            annotations: {
              'workers/message': marker,
            },
          }),
        })
      );
      if (!response) return null;
      if (response.status !== 200 && response.status !== 201) {
        await settle(response);
        return false;
      }
      const body = await withinDeadline(context, () =>
        readBoundedBody(response, MAX_CF_BYTES)
      );
      return body.kind === 'ok' && JSON.parse(body.text)?.success === true;
    }
    if (!settings.opsKey || !HALL_KINDS.has(request.kind)) return false;
    const url = hallUrl(settings.hall, '/api/ops/actions');
    const idempotencyKey = await opsIdempotencyKey(request.id);
    const body = JSON.stringify({
      id: request.id,
      kind: request.kind,
      revert: request.revert,
      params: request.params,
      source: OPS_SOURCE,
    });
    const assertion = await opsAssertion({
      key: settings.opsKey,
      confirmOnly: request.confirmOnly,
      path: url.pathname,
      kind: request.kind,
      idempotencyKey,
      body,
      timestamp: Math.floor(context.now() / 1000),
      nonce: opsNonce(),
    });
    const response = await dispatch(() =>
      call(context, url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          'User-Agent': context.userAgent,
          [OPS_ASSERTION_HEADER]: assertion,
          ...(request.confirmOnly ? { 'X-Edufest-Confirm-Only': '1' } : {}),
        },
        body,
      })
    );
    if (!response) return null;
    if (response.status !== 200) {
      await settle(response);
      return false;
    }
    const read = await withinDeadline(context, () =>
      readBoundedBody(response, MAX_OPS_BYTES)
    );
    if (read.kind !== 'ok') return false;
    const result = JSON.parse(read.text) as {
      ok?: unknown;
      id?: unknown;
      kind?: unknown;
    };
    return (
      result.ok === true &&
      result.id === request.id &&
      result.kind === request.kind
    );
  } catch {
    return false;
  }
}

/** The human hold Mira or the owner sets with the control CLI. */
export function parseHold(raw: string | null, now: number): HumanHold | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<HumanHold>;
    if (
      typeof value.by === 'string' &&
      typeof value.reason === 'string' &&
      typeof value.until === 'number' &&
      Number.isFinite(value.until)
    )
      return value.until > now
        ? {
            by: value.by.slice(0, 32),
            reason: value.reason.slice(0, 200),
            until: value.until,
          }
        : null;
  } catch {
    // A malformed hold is treated as a hold: a human wrote something.
  }
  return { by: 'unknown', reason: 'unreadable hold', until: now + 60_000 };
}
