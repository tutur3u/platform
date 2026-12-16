import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { runCiOperation } from './ci-registry';
import { MemoryCiStore } from './ci-store';
import { runOperation } from './environment-service';
import { handle, type RouterEnv } from './http';
import {
  matchesOperatorToken,
  MIN_OPERATOR_TOKEN_NEXT_LENGTH,
} from './http-shared';
import { runMainFollowOperation } from './main-follow-core';
import { MemoryMainFollowStore } from './main-follow-store';
import { MemoryStore } from './store';
import { AUDIENCE, githubSigner, REPOSITORY_ID } from './test-support';

const PRIMARY_TOKEN = 'primary-operator-token-'.repeat(2);
const NEXT_TOKEN = 'next-rotation-operator-token-'.repeat(2);
const WRONG_TOKEN = 'wrong-operator-token-'.repeat(2);

let signer: Awaited<ReturnType<typeof githubSigner>>;

function makeEnv(overrides: Partial<RouterEnv> = {}): RouterEnv {
  const stores = new Map<string, MemoryStore>();
  const ciStore = new MemoryCiStore();
  const mfStore = new MemoryMainFollowStore();
  return {
    enabled: true,
    ciEnabled: true,
    mainFollowEnabled: true,
    audience: AUDIENCE,
    repositoryId: REPOSITORY_ID,
    operatorToken: PRIMARY_TOKEN,
    operatorTokenNext: NEXT_TOKEN,
    keys: async (kid) => (kid === signer.jwk.kid ? signer.jwk : null),
    now: Date.now,
    call: async (name, context, operation) => {
      if (!stores.has(name)) stores.set(name, new MemoryStore());
      return runOperation(
        stores.get(name)!,
        (work) => work(),
        context,
        operation,
        Date.now(),
        () => crypto.randomUUID()
      );
    },
    ciCall: async (operation) =>
      runCiOperation(ciStore, (work) => work(), operation, Date.now()),
    mainFollowCall: async (operation) =>
      runMainFollowOperation(mfStore, (work) => work(), operation, Date.now()),
    mainFollowSchedule: async () => undefined,
    ...overrides,
  };
}

function makeRequest(
  path: string,
  {
    method = 'GET',
    token,
    actor = 'operator-1',
    body,
  }: {
    method?: string;
    token?: string;
    actor?: string | null;
    body?: unknown;
  } = {}
) {
  const headers: Record<string, string> = {};
  if (token !== undefined) headers.authorization = `Bearer ${token}`;
  if (actor !== null) headers['x-deploy-actor'] = actor;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return new Request(`https://deploy.tuturuuu.com${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('accept-only DEPLOY_COORDINATOR_OPERATOR_TOKEN_NEXT rotation slot', () => {
  beforeAll(async () => {
    signer = await githubSigner();
  });

  it('dual-accepts primary and next tokens on core environment operator routes and rejects others with 404', async () => {
    const env = makeEnv();

    const primaryRes = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: PRIMARY_TOKEN,
      }),
      env
    );
    expect(primaryRes.status).toBe(200);

    const nextRes = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: NEXT_TOKEN,
      }),
      env
    );
    expect(nextRes.status).toBe(200);

    const wrongRes = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: WRONG_TOKEN,
      }),
      env
    );
    expect(wrongRes.status).toBe(404);

    const missingActorRes = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: NEXT_TOKEN,
        actor: null,
      }),
      env
    );
    expect(missingActorRes.status).toBe(400);
  });

  it('accepts next token on /v1/ci/main operator routes and rejects wrong token with 404', async () => {
    const env = makeEnv();

    const nextRes = await handle(
      makeRequest('/v1/ci/main', { token: NEXT_TOKEN }),
      env
    );
    expect(nextRes.status).toBe(200);

    const wrongRes = await handle(
      makeRequest('/v1/ci/main', { token: WRONG_TOKEN }),
      env
    );
    expect(wrongRes.status).toBe(404);
  });

  it('accepts next token on operator-allowed main-follow routes but still refuses both operator tokens on tagger-only routes', async () => {
    const env = makeEnv();

    const statusRes = await handle(
      makeRequest('/v1/main-follow/status', { token: NEXT_TOKEN }),
      env
    );
    expect(statusRes.status).toBe(200);

    const stateRes = await handle(
      makeRequest('/v1/main-follow/state', { token: NEXT_TOKEN }),
      env
    );
    expect(stateRes.status).toBe(200);

    for (const token of [PRIMARY_TOKEN, NEXT_TOKEN]) {
      const claimRes = await handle(
        makeRequest('/v1/main-follow/claim', {
          method: 'POST',
          token,
          body: { runId: 12345 },
        }),
        env
      );
      expect(claimRes.status).toBe(401);
    }
  });

  it('refuses short, empty, or whitespace-containing next token values even when presented verbatim', async () => {
    const httpInvalidNextValues = [
      '',
      'disabled',
      'unset',
      'a'.repeat(MIN_OPERATOR_TOKEN_NEXT_LENGTH - 1),
      ' '.repeat(MIN_OPERATOR_TOKEN_NEXT_LENGTH),
      `${'a'.repeat(20)} ${'b'.repeat(20)}`,
    ];

    expect(
      await matchesOperatorToken(
        `${'a'.repeat(20)}\n${'b'.repeat(20)}`,
        PRIMARY_TOKEN,
        `${'a'.repeat(20)}\n${'b'.repeat(20)}`
      )
    ).toBe(false);

    for (const badNext of httpInvalidNextValues) {
      expect(await matchesOperatorToken(badNext, PRIMARY_TOKEN, badNext)).toBe(
        false
      );
      const env = makeEnv({ operatorTokenNext: badNext });
      const res = await handle(
        makeRequest('/v1/projects/database/environments/production', {
          token: badNext,
        }),
        env
      );
      expect(res.status).toBe(404);
      // Primary token still authenticates cleanly.
      const okRes = await handle(
        makeRequest('/v1/projects/database/environments/production', {
          token: PRIMARY_TOKEN,
        }),
        env
      );
      expect(okRes.status).toBe(200);
    }
  });

  it('retires the old primary token cleanly once primary is promoted and next is unset', async () => {
    const postRotationEnv = makeEnv({
      operatorToken: NEXT_TOKEN,
      operatorTokenNext: undefined,
    });

    const newRes = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: NEXT_TOKEN,
      }),
      postRotationEnv
    );
    expect(newRes.status).toBe(200);

    const oldRes = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: PRIMARY_TOKEN,
      }),
      postRotationEnv
    );
    expect(oldRes.status).toBe(404);
  });

  it('fails closed when both operator slots are absent and wires DEPLOY_COORDINATOR_OPERATOR_TOKEN_NEXT in worker.ts', async () => {
    const emptyEnv = makeEnv({
      operatorToken: undefined,
      operatorTokenNext: undefined,
    });
    const res = await handle(
      makeRequest('/v1/projects/database/environments/production', {
        token: NEXT_TOKEN,
      }),
      emptyEnv
    );
    expect(res.status).toBe(404);

    const workerSource = readFileSync(
      new URL('./worker.ts', import.meta.url),
      'utf8'
    );
    expect(workerSource).toContain(
      'DEPLOY_COORDINATOR_OPERATOR_TOKEN_NEXT?: string;'
    );
    expect(workerSource).toContain(
      'operatorTokenNext: env.DEPLOY_COORDINATOR_OPERATOR_TOKEN_NEXT,'
    );
  });
});
