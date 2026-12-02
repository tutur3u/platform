import {
  type ActionRequest,
  type Delivery,
  type HallSnapshot,
  type HumanHold,
  parseHallSnapshot,
} from '@tuturuuu/edufest-ops';
import { withinDeadline } from '../deadline';
import { postPrivateRpc } from '../maintenance-rpc';
import type { ProcessorContext } from '../types';
import type { SentinelSettings } from './config';

// Network edges of the sentinel. Every call has its own short timeout inside
// the run deadline, never follows redirects, and reads a bounded body.

const CALL_TIMEOUT_MS = 4_000;
const MAX_HALL_BYTES = 64 * 1024;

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
      new URL('/api/obs/health', settings.hall),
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
      ) ||
      Number(response.headers.get('content-length') ?? 0) > MAX_HALL_BYTES
    ) {
      await settle(response);
      return null;
    }
    const text = await withinDeadline(context, () => response.text());
    if (text.length > MAX_HALL_BYTES) return null;
    return parseHallSnapshot(JSON.parse(text));
  } catch {
    return null;
  }
}

async function hmacHex(secret: string, payload: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(payload)
  );
  return Array.from(new Uint8Array(mac), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
}

/** `x-edufest-signature` = hex HMAC-SHA256 of `${timestamp}.${body}`. */
export async function signWebhook(
  secret: string,
  timestamp: number,
  body: string
) {
  return hmacHex(secret, `${timestamp}.${body}`);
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
 * Executes one action. Hall actions go to the hall's ops endpoint with an
 * idempotency key; a rollback points 100% of the hall Worker at the pinned
 * last known good version, the same operation as `wrangler rollback`.
 */
export async function execute(
  context: Ctx,
  settings: SentinelSettings,
  request: ActionRequest
): Promise<boolean> {
  try {
    if (request.kind === 'worker.rollback') {
      const rollback = settings.rollback;
      const versionId = settings.config.recovery.rollbackVersionId;
      if (!rollback || !versionId || request.revert) return false;
      const response = await call(
        context,
        `https://api.cloudflare.com/client/v4/accounts/${rollback.accountId}/workers/scripts/${rollback.script}/deployments`,
        {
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
              'workers/message': `edufest-sentinel rollback ${request.id}`,
            },
          }),
        }
      );
      return settle(response);
    }
    if (!settings.opsToken) return false;
    const response = await call(
      context,
      new URL('/api/ops/actions', settings.hall),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.opsToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': request.id,
          'User-Agent': context.userAgent,
        },
        body: JSON.stringify({
          id: request.id,
          kind: request.kind,
          revert: request.revert,
          params: request.params,
          source: 'edufest-sentinel',
        }),
      }
    );
    return settle(response);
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
