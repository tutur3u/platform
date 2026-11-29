import { vi } from 'vitest';
import { dispatchScheduledJobs } from './dispatch';
import { LedgerCore, localLedger, memoryLedgerStore } from './ledger';
import { RECONCILE_JOB } from './processors/auto-publish-reconcile';
import { RECONCILE_WORKERS } from './processors/auto-publish-reconcile/catalog';

export const CRON = '*/30 * * * *';
export const HOUR = 3_600_000;
export const T0 = Date.parse('2026-11-28T10:00:00Z');
export const PROD = 'a'.repeat(40);
export const OLD = 'b'.repeat(40);
export const GH_TOKEN = 'disposable-github-read-token';
export const CF_TOKEN = 'disposable-cloudflare-read-token';
export const without = (...keys: string[]) =>
  Object.fromEntries(
    Object.entries(baseEnv).filter(([key]) => !keys.includes(key))
  );
export const baseEnv: Record<string, string> = {
  AUTO_PUBLISH_RECONCILE_CLOUDFLARE_TOKEN: CF_TOKEN,
  AUTO_PUBLISH_RECONCILE_GITHUB_TOKEN: GH_TOKEN,
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
  CRON_CONTROL_ENABLED_JOBS: RECONCILE_JOB,
  SUPABASE_SECRET_KEY: 'disposable-service-key',
  SUPABASE_URL: 'https://database.example.test',
};

type Deployment = {
  created_on: string;
  id: string;
  versions: { percentage: number; version_id: string }[];
};

export function world() {
  const iso = (time: number) => new Date(time).toISOString();
  const state = {
    clock: T0,
    /** Advance the clock by this much on every provider request. */
    perRequestMs: 0,
    variables: [
      {
        name: 'SERVING_WORKERS_PUBLICATION',
        value: 'enabled',
        updated_at: iso(T0 - 100 * HOUR),
      },
      {
        name: 'PRODUCTION_AUTO_PUBLISH',
        value: 'enabled',
        updated_at: iso(T0 - 100 * HOUR),
      },
    ] as { name: string; value: string; updated_at: string }[],
    variablesTotal: null as number | null,
    productionSha: PROD,
    deployments: new Map<string, Deployment | null>(),
    buildInfo: new Map<string, string>(),
    failCloudflare: null as number | null,
    failGithub: null as number | null,
    recipients: 2,
    invalidAlertResponse: false,
    alerts: new Map<string, Record<string, unknown>>(),
    notifications: 0,
    stopAfterGithub: null as null | (() => Promise<void>),
  };
  for (const worker of RECONCILE_WORKERS) {
    state.deployments.set(worker.script, {
      created_on: iso(T0 - 10 * HOUR),
      id: `dep-${worker.script}`,
      versions: [{ percentage: 100, version_id: `ver-${worker.script}` }],
    });
    state.buildInfo.set(worker.buildInfo, PROD);
  }
  const calls: { method: string; url: string; auth: string | null }[] = [];
  const rpc: Record<string, unknown>[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.hostname === 'database.example.test') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      rpc.push({ path: url.pathname, ...body });
      const key = String(body.p_dedupe_key);
      if (state.alerts.has(key)) return Response.json(null);
      if (state.recipients === 0) return Response.json(0);
      state.alerts.set(key, body);
      state.notifications += state.recipients;
      if (state.invalidAlertResponse) return new Response('not JSON');
      return Response.json(state.recipients);
    }
    calls.push({
      method,
      url: url.toString(),
      auth: new Headers(init?.headers).get('Authorization'),
    });
    state.clock += state.perRequestMs;
    if (url.hostname === 'api.github.com') {
      if (state.failGithub)
        return new Response('nope', { status: state.failGithub });
      if (url.pathname.endsWith('/actions/variables')) {
        const page = Number(url.searchParams.get('page'));
        const per = Number(url.searchParams.get('per_page'));
        const slice = state.variables.slice((page - 1) * per, page * per);
        return Response.json({
          total_count: state.variablesTotal ?? state.variables.length,
          variables: slice,
        });
      }
      if (url.pathname.endsWith('/git/ref/heads/production')) {
        await state.stopAfterGithub?.();
        return Response.json({ object: { sha: state.productionSha } });
      }
    }
    if (url.hostname === 'api.cloudflare.com') {
      if (state.failCloudflare)
        return new Response('nope', { status: state.failCloudflare });
      const script = url.pathname.split('/scripts/')[1]!.split('/')[0]!;
      const deployment = state.deployments.get(script);
      if (deployment === undefined)
        return new Response('missing', { status: 404 });
      return Response.json({
        success: true,
        result: { deployments: deployment ? [deployment] : [] },
      });
    }
    const sha = state.buildInfo.get(url.toString());
    if (sha)
      return Response.json({ commitHash: sha, environment: 'production' });
    return new Response('not found', { status: 404 });
  });
  const { store } = memoryLedgerStore();
  const core = new LedgerCore(store);
  const run = (env: Record<string, string> = baseEnv, at = state.clock) =>
    dispatchScheduledJobs(CRON, at, env, {
      fetch: fetchMock,
      ledger: () => localLedger(core),
      now: () => state.clock,
      sleep: async () => undefined,
    });
  return { state, calls, rpc, core, run };
}

export function report(
  reports: Awaited<ReturnType<ReturnType<typeof world>['run']>>
) {
  const found = reports.find((entry) => entry.id === RECONCILE_JOB);
  if (!found || !('attempts' in found)) throw new Error(JSON.stringify(found));
  return found;
}

export const flag = (w: ReturnType<typeof world>) => {
  // A stale stop, a leftover 0% candidate past its TTL and a lagging Worker.
  w.state.variables.push({
    name: 'PRODUCTION_AUTO_PUBLISH_SERVING',
    value: 'stopped',
    updated_at: new Date(T0 - 30 * HOUR).toISOString(),
  });
  w.state.deployments.set('tuturuuu-learn', {
    created_on: new Date(T0 - 5 * HOUR).toISOString(),
    id: 'dep-split',
    versions: [
      { percentage: 100, version_id: 'ver-old' },
      { percentage: 0, version_id: 'ver-candidate' },
    ],
  });
  w.state.buildInfo.set(RECONCILE_WORKERS[0]!.buildInfo, OLD);
};

export function isCloudflareCall(call: { url: string }) {
  return new URL(call.url).hostname === 'api.cloudflare.com';
}
