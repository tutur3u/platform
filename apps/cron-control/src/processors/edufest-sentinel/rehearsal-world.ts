import {
  type ActionRequest,
  DRILL_START,
  type ScenarioId,
  SimulatedHall,
} from '@tuturuuu/edufest-ops';
import {
  decodeOpsSecret,
  opsIdempotencyKey,
  receiveHallAction,
  receiveWebhook,
} from '@tuturuuu/edufest-ops';

// A local rehearsal stack behind one fetch: the hall (health read and ops
// endpoint over the simulated hall), the Mastermind store, the Mira desk
// webhook, the operator alert RPC and the Cloudflare deployments API. Tests
// drive the real Cron Control dispatch against it; nothing leaves the process.

export const HALL_ORIGIN = 'https://hall.rehearsal.test';
/** The Hall lives under a base path, as on showcase.ieeai.net/edufest. */
export const HALL = `${HALL_ORIGIN}/edufest`;
export const STORE_URL = 'https://store.rehearsal.test';
export const MIRA_URL = 'https://mira.rehearsal.test/hooks/edufest';
export const SUPABASE_URL = 'https://db.rehearsal.test';
export const STORE_TOKEN = 'rehearsal-store-token-0000000000000000';
export const OBS_TOKEN = 'rehearsal-obs-token-0000';
/** 32 bytes of 0x07, base64url. */
export const OPS_SECRET = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc';
export const MIRA_SECRET = 'rehearsal-mira-webhook-secret-000000000';
export const CF_TOKEN = 'rehearsal-cf-deploy-token-000';
export const CF_ACCOUNT = 'a'.repeat(32);

export interface MiraAlert {
  channel: string;
  kind: string;
  level: string;
  scenario?: ScenarioId;
  subject?: string;
  runbook?: string;
  at: number;
}

export function rehearsalEnv(
  overrides: Record<string, string | undefined> = {}
) {
  return {
    CRON_CONTROL_ENABLED_JOBS: 'edufest-sentinel',
    CRON_CONTROL_OPERATOR_TOKEN: 'rehearsal-operator-token-000000000000',
    MASTERMIND_STORE_URL: STORE_URL,
    MASTERMIND_STORE_TOKEN: STORE_TOKEN,
    EDUFEST_SENTINEL_HALL_ORIGIN: HALL,
    EDUFEST_SENTINEL_OBS_TOKEN: OBS_TOKEN,
    EDUFEST_SENTINEL_OPS_SECRET: OPS_SECRET,
    EDUFEST_SENTINEL_MODE: 'act',
    EDUFEST_SENTINEL_ACTIONS:
      'shard.restart,ratelimit.tighten,killswitch.flip,worker.rollback',
    EDUFEST_SENTINEL_ROLLBACK_VERSION_ID: 'v-good-0001',
    EDUFEST_SENTINEL_CF_ACCOUNT_ID: CF_ACCOUNT,
    EDUFEST_SENTINEL_CF_SCRIPT: 'edufest-hall',
    EDUFEST_SENTINEL_CF_DEPLOY_TOKEN: CF_TOKEN,
    EDUFEST_SENTINEL_MIRA_WEBHOOK_URL: MIRA_URL,
    EDUFEST_SENTINEL_MIRA_WEBHOOK_SECRET: MIRA_SECRET,
    EDUFEST_SENTINEL_EVENT_END: new Date(
      DRILL_START + 2 * 60 * 60_000
    ).toISOString(),
    EDUFEST_SENTINEL_OWNER_ALERTS: '1',
    SUPABASE_URL,
    SUPABASE_SECRET_KEY: 'rehearsal-service-key-000000000000',
    ...overrides,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function rehearsalWorld() {
  const hall = new SimulatedHall();
  const store = new Map<string, string>();
  const mira: MiraAlert[] = [];
  const owner: { key: string; title: string }[] = [];
  const rollbacks: string[] = [];
  const hallActions: ActionRequest[] = [];
  const failing = new Set<string>();
  const seenNonces = new Map<string, number>();
  const miraReplies = new Map<string, string>();
  const deployments: unknown[] = [];
  const hooks: {
    health?: (snapshot: ReturnType<SimulatedHall['snapshot']>) => unknown;
    beforeRead?: (keys: string[]) => Promise<void>;
    beforeCas?: (key: string, value: string) => boolean;
    afterApply?: () => boolean;
  } = {};
  const replies = new Map<
    string,
    { body: string; reply: unknown; action: ActionRequest }
  >();
  const opsKey = decodeOpsSecret(OPS_SECRET) as Uint8Array;
  const counts = {
    hall: 0,
    store: 0,
    mira: 0,
    owner: 0,
    ops: 0,
    cloudflare: 0,
  };

  const fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const url = new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    );
    const auth = new Headers(init?.headers).get('authorization');
    if (
      url.origin === HALL_ORIGIN &&
      url.pathname === '/edufest/api/obs/health'
    ) {
      counts.hall += 1;
      if (auth !== `Bearer ${OBS_TOKEN}`)
        return json({ error: 'unauthorized' }, 401);
      const original = hall.snapshot(clock.now);
      const snapshot = hooks.health ? hooks.health(original) : original;
      return snapshot ? json(snapshot) : new Response('down', { status: 503 });
    }
    if (
      url.origin === HALL_ORIGIN &&
      url.pathname === '/edufest/api/ops/actions'
    ) {
      counts.ops += 1;
      if (auth || init?.method !== 'POST')
        return json({ error: 'unauthorized' }, 401);
      let reply: unknown;
      const status = await receiveHallAction({
        request: new Request(url, init),
        path: url.pathname,
        key: opsKey,
        nowSeconds: Math.floor(clock.now / 1000),
        policy: {
          shards: new Set(['s1', 's2', 's3', 's4']),
          features: new Set(),
        },
        claimNonce: async (nonce, expiry) => {
          for (const [key, until] of seenNonces)
            if (until <= Math.floor(clock.now / 1000)) seenNonces.delete(key);
          if (seenNonces.has(nonce)) return false;
          seenNonces.set(nonce, expiry);
          return true;
        },
        commit: async (key, fingerprint, value, confirmOnly) => {
          const stored = replies.get(key);
          if (stored) {
            reply = stored.reply;
            return stored.body === fingerprint ? 200 : 409;
          }
          if (confirmOnly) return 404;
          const action = value as ActionRequest;
          if (action.revert) {
            const original = replies.get(
              await opsIdempotencyKey(action.id.slice(0, -':revert'.length))
            )?.action;
            if (
              !original ||
              original.revert ||
              original.kind !== action.kind ||
              original.params.factor !== action.params.factor ||
              original.params.minutes !== action.params.minutes ||
              original.params.feature !== action.params.feature
            )
              return 409;
          }
          if (failing.has('ops')) return 503;
          // The rehearsal models a single atomic durable storage transaction.
          const concurrent = replies.get(key);
          if (concurrent) {
            reply = concurrent.reply;
            return concurrent.body === fingerprint ? 200 : 409;
          }
          hallActions.push(action);
          hall.apply(action);
          reply = { ok: true, id: action.id, kind: action.kind };
          replies.set(key, { body: fingerprint, reply, action });
          return hooks.afterApply?.() ? 503 : 200;
        },
      });
      return json(status === 200 ? reply : { error: 'rejected' }, status);
    }
    if (url.href === MIRA_URL) {
      counts.mira += 1;
      const status = await receiveWebhook({
        request: new Request(url, init),
        secret: MIRA_SECRET,
        now: clock.now,
        namespace: 'mira',
        allow: (value, key) => {
          if (!value || typeof value !== 'object') return false;
          const alert = value as {
            v?: unknown;
            source?: unknown;
            channel?: unknown;
            message?: { id?: unknown };
          };
          return (
            alert.v === 1 &&
            alert.source === 'edufest-sentinel' &&
            (alert.channel === 'mira' || alert.channel === 'whatsapp') &&
            typeof alert.message?.id === 'string' &&
            key === `${alert.channel}:${alert.message.id}`.slice(0, 200)
          );
        },
        commit: async (key, fingerprint, value) => {
          const previous = miraReplies.get(key);
          if (previous) return previous === fingerprint ? 204 : 409;
          if (failing.has('mira')) return 503;
          const alert = value as {
            channel: string;
            message: Omit<MiraAlert, 'channel'>;
          };
          mira.push({ channel: alert.channel, ...alert.message });
          miraReplies.set(key, fingerprint);
          return 204;
        },
      });
      return new Response(null, { status });
    }
    let body;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : null;
    } catch {
      return json({ error: 'invalid' }, 400);
    }
    if (url.origin === STORE_URL && url.pathname === '/v1/ops') {
      counts.store += 1;
      if (auth !== `Bearer ${STORE_TOKEN}`)
        return json({ ok: false, error: 'unauthorized' }, 401);
      if (failing.has('store')) return json({ ok: false, error: 'stopped' });
      const ops = body.ops as Record<string, unknown>[];
      if (hooks.beforeRead)
        for (const op of ops)
          if (op.op === 'mget') await hooks.beforeRead(op.ks as string[]);
      const results = ops.map((op) => {
        const k = op.k as string;
        switch (op.op) {
          case 'mget':
            return (op.ks as string[]).map((key) => store.get(key) ?? null);
          case 'cas':
            if (hooks.beforeCas?.(k, op.v as string) === false) return false;
            if ((store.get(k) ?? null) !== op.expect) return false;
            store.set(k, op.v as string);
            return true;
          case 'cad':
            if (store.get(k) !== op.expect) return false;
            store.delete(k);
            return true;
          case 'set':
            store.set(k, op.v as string);
            return true;
          default:
            return null;
        }
      });
      return json({ ok: true, results });
    }
    if (
      url.origin === SUPABASE_URL &&
      url.pathname === '/rest/v1/rpc/send_root_operator_alert'
    ) {
      counts.owner += 1;
      if (failing.has('owner')) return new Response(null, { status: 503 });
      if (!owner.some((entry) => entry.key === body.p_dedupe_key))
        owner.push({ key: body.p_dedupe_key, title: body.p_title });
      return json(1);
    }
    if (url.origin === 'https://api.cloudflare.com') {
      counts.cloudflare += 1;
      if (auth !== `Bearer ${CF_TOKEN}`) return json({ success: false }, 403);
      if (
        url.pathname !==
        `/client/v4/accounts/${CF_ACCOUNT}/workers/scripts/edufest-hall/deployments`
      )
        return json({ success: false }, 404);
      if (init?.method === 'GET')
        return json({ success: true, result: { deployments } });
      if (
        init?.method !== 'POST' ||
        body.versions.length !== 1 ||
        body.versions[0].version_id !== 'v-good-0001' ||
        body.versions[0].percentage !== 100
      )
        return json({ success: false }, 403);
      deployments.push(body);
      rollbacks.push(body.versions[0].version_id);
      hall.apply({
        id: 'cf',
        kind: 'worker.rollback',
        subject: 'global',
        scenario: 'bad-deploy',
        incidentKey: 'bad-deploy:global',
        revert: false,
        params: {},
      });
      return hooks.afterApply?.()
        ? json({ success: false }, 503)
        : json({ success: true, result: {} });
    }
    throw new Error(`Unexpected request ${url.href}`);
  };
  const clock = { now: 0 };
  return {
    hall,
    hooks,
    store,
    mira,
    owner,
    rollbacks,
    hallActions,
    failing,
    counts,
    fetch,
    clock,
    replies,
  };
}
