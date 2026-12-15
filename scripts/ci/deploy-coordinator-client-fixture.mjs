import assert from 'node:assert/strict';
import { createClient } from './deploy-coordinator-client.mjs';

export const ENV = {
  DEPLOY_COORDINATOR_MODE: 'enforce',
  DEPLOY_COORDINATOR_ORIGIN: 'https://coordinator.test/',
  DC_PROJECT: 'calendar',
  DC_ENVIRONMENT: 'production',
  DC_MAX_WAIT_MINUTES: '2',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://tokens.test/request?api-version=2',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
  GITHUB_RUN_ID: '42',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_JOB: 'deploy',
};

function fakeServer(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    const { pathname, search } = new URL(url);
    calls.push({ path: pathname + search, init });
    if (url.startsWith('https://tokens.test/')) {
      assert.match(url, /audience=tuturuuu-deploy-coordinator/);
      return new Response(JSON.stringify({ value: 'oidc-token' }));
    }
    const key = pathname.replace(/[0-9a-f-]{36}/, ':id');
    const queue = routes[`${init.method} ${key}`];
    assert.ok(queue?.length, `unexpected ${init.method} ${key}`);
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
    });
  };
  return { fetch, calls };
}

export function run(env, routes, git) {
  const server = fakeServer(routes);
  const logs = [];
  const slept = [];
  let clock = 0;
  const sleep = async (ms) => {
    slept.push(ms);
    clock += ms;
  };
  const client = createClient({
    env: { ...ENV, ...env },
    fetch: server.fetch,
    git,
    sleep,
    log: (line) => logs.push(line),
  });
  const state = { value: null, heartbeats: 0 };
  const deps = {
    now: () => clock,
    sleep,
    writeState: (value) => {
      state.value = value;
    },
    startHeartbeat: () => {
      state.heartbeats += 1;
    },
  };
  return { client, deps, server, logs, slept, state };
}
