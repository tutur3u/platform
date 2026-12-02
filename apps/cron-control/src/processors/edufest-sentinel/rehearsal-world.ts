import {
  type ActionRequest,
  type ScenarioId,
  SimulatedHall,
} from '@tuturuuu/edufest-ops';
import { signWebhook } from './io';

// A local rehearsal stack behind one fetch: the hall (health read and ops
// endpoint over the simulated hall), the Mastermind store, the Mira desk
// webhook, the operator alert RPC and the Cloudflare deployments API. Tests
// drive the real Cron Control dispatch against it; nothing leaves the process.

export const HALL = 'https://hall.rehearsal.test';
export const STORE_URL = 'https://store.rehearsal.test';
export const MIRA_URL = 'https://mira.rehearsal.test/hooks/edufest';
export const SUPABASE_URL = 'https://db.rehearsal.test';
export const STORE_TOKEN = 'rehearsal-store-token-0000000000000000';
export const OBS_TOKEN = 'rehearsal-obs-token-0000';
export const OPS_TOKEN = 'rehearsal-ops-token-0000';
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
    EDUFEST_SENTINEL_OPS_TOKEN: OPS_TOKEN,
    EDUFEST_SENTINEL_MODE: 'act',
    EDUFEST_SENTINEL_ACTIONS:
      'shard.restart,shard.rebalance,ratelimit.tighten,killswitch.flip,worker.rollback',
    EDUFEST_SENTINEL_ROLLBACK_VERSION_ID: 'v-good-0001',
    EDUFEST_SENTINEL_CF_ACCOUNT_ID: CF_ACCOUNT,
    EDUFEST_SENTINEL_CF_SCRIPT: 'edufest-hall',
    EDUFEST_SENTINEL_CF_DEPLOY_TOKEN: CF_TOKEN,
    EDUFEST_SENTINEL_MIRA_WEBHOOK_URL: MIRA_URL,
    EDUFEST_SENTINEL_MIRA_WEBHOOK_SECRET: MIRA_SECRET,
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
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url.origin === HALL && url.pathname === '/api/obs/health') {
      counts.hall += 1;
      if (auth !== `Bearer ${OBS_TOKEN}`)
        return json({ error: 'unauthorized' }, 401);
      const snapshot = hall.snapshot(clock.now);
      return snapshot ? json(snapshot) : new Response('down', { status: 503 });
    }
    if (url.origin === HALL && url.pathname === '/api/ops/actions') {
      counts.ops += 1;
      if (auth !== `Bearer ${OPS_TOKEN}`)
        return json({ error: 'unauthorized' }, 401);
      hallActions.push(body);
      hall.apply(body);
      return json({ ok: true });
    }
    if (url.origin === STORE_URL && url.pathname === '/v1/ops') {
      counts.store += 1;
      if (auth !== `Bearer ${STORE_TOKEN}`)
        return json({ ok: false, error: 'unauthorized' }, 401);
      if (failing.has('store')) return json({ ok: false, error: 'stopped' });
      const results = (body.ops as Record<string, unknown>[]).map((op) => {
        const k = op.k as string;
        switch (op.op) {
          case 'mget':
            return (op.ks as string[]).map((key) => store.get(key) ?? null);
          case 'cas':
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
    if (url.href === MIRA_URL) {
      counts.mira += 1;
      const headers = new Headers(init?.headers);
      const timestamp = Number(headers.get('x-edufest-timestamp'));
      const expected = await signWebhook(
        MIRA_SECRET,
        timestamp,
        String(init?.body)
      );
      if (headers.get('x-edufest-signature') !== expected)
        return new Response(null, { status: 401 });
      if (failing.has('mira')) return new Response(null, { status: 503 });
      mira.push({ channel: body.channel, ...body.message });
      return new Response(null, { status: 204 });
    }
    if (
      url.origin === SUPABASE_URL &&
      url.pathname === '/rest/v1/rpc/send_root_operator_alert'
    ) {
      counts.owner += 1;
      if (failing.has('owner')) return new Response(null, { status: 503 });
      owner.push({ key: body.p_dedupe_key, title: body.p_title });
      return json(1);
    }
    if (url.origin === 'https://api.cloudflare.com') {
      counts.cloudflare += 1;
      if (auth !== `Bearer ${CF_TOKEN}`) return json({ success: false }, 403);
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
      return json({ success: true, result: {} });
    }
    throw new Error(`Unexpected request ${url.href}`);
  };
  const clock = { now: 0 };
  return {
    hall,
    store,
    mira,
    owner,
    rollbacks,
    hallActions,
    failing,
    counts,
    fetch,
    clock,
  };
}
