import { sha256Hex } from './auth';
import { type BudgetState, emptyState } from './budget';
import {
  BUDGET_STORAGE_KEY,
  type BudgetTransaction,
  TurboCacheBudget,
} from './budget-object';
import type {
  Env,
  R2BucketLike,
  R2ObjectBodyLike,
  R2ObjectLike,
  RateLimiterLike,
} from './config';
import { HOST, type KeySource } from './identity';
import { createHandler } from './worker';

// In-memory doubles that count every billable operation so tests can pin the
// exact R2 and Durable Object cost of each request.

interface StoredObject {
  bytes: ArrayBuffer;
  uploaded: Date;
  customMetadata: Record<string, string>;
}

export class FakeBucket implements R2BucketLike {
  readonly objects = new Map<string, StoredObject>();
  readonly ops = { get: 0, put: 0 };
  readonly controlOps = { get: 0, put: 0 };
  constructor(private readonly now: () => Date) {}

  private meta(object: StoredObject): R2ObjectLike {
    return {
      uploaded: object.uploaded,
      size: object.bytes.byteLength,
      customMetadata: object.customMetadata,
    };
  }

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    (key.startsWith('_control/') ? this.controlOps : this.ops).get += 1;
    const object = this.objects.get(key);
    if (!object) return null;
    return { ...this.meta(object), body: new Response(object.bytes).body! };
  }

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | string,
    options?: { customMetadata?: Record<string, string>; onlyIf?: Headers }
  ) {
    (key.startsWith('_control/') ? this.controlOps : this.ops).put += 1;
    if (options?.onlyIf?.get('if-none-match') === '*' && this.objects.has(key))
      return null;
    const bytes = await new Response(value).arrayBuffer();
    const object = {
      bytes,
      uploaded: this.now(),
      customMetadata: options?.customMetadata ?? {},
    };
    this.objects.set(key, object);
    return this.meta(object);
  }
}

export class FakeStorage {
  private pending: Promise<void> = Promise.resolve();
  readonly values = new Map<string, unknown>();
  async get<T>(key: string) {
    return structuredClone(this.values.get(key)) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    this.values.set(key, structuredClone(value));
  }
  transaction<T>(callback: (txn: BudgetTransaction) => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      const before = new Map(this.values);
      try {
        return await callback(this);
      } catch (error) {
        this.values.clear();
        for (const [key, value] of before) this.values.set(key, value);
        throw error;
      }
    });
    this.pending = result.then(
      () => {},
      () => {}
    );
    return result;
  }
}

export class FakeLimiter implements RateLimiterLike {
  calls = 0;
  constructor(private readonly allowed: number) {}
  async limit() {
    this.calls += 1;
    return { success: this.calls <= this.allowed };
  }
}

export function createBudgetNamespace(
  storage: FakeStorage,
  env: () => Env,
  now: () => Date
) {
  const counter = { fetches: 0 };
  const namespace = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (input: Request | string, init?: RequestInit) => {
        counter.fetches += 1;
        // A fresh object per call models eviction/restart: all state must
        // come from durable storage.
        const object = new TurboCacheBudget({ storage }, env(), now);
        return object.fetch(new Request(input, init));
      },
    }),
  };
  return { namespace, counter };
}

export const ADMIN = 'admin-token-0123456789abcdefghijklmnopqrstuvwxyz';
export const TAG = `${'A'.repeat(86)}==`;
export const RUN = 52_000_000_000;
export const SNAPSHOT = '/v1/snapshots/type-check';

const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const pair = crypto.subtle.generateKey(
  {
    ...algorithm,
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  },
  true,
  ['sign', 'verify']
);

export const TEAM = 'example';
export const AUDIENCE = 'a'.repeat(64);
export const CLIENT = `${'1'.repeat(32)}.access`;

export function machinesFor(changes: object = {}, machine: object = {}) {
  return JSON.stringify({
    team: TEAM,
    audience: AUDIENCE,
    machines: [
      {
        name: 'server',
        client: CLIENT,
        from: '2026-10-01',
        until: '2026-12-01',
        ...machine,
      },
    ],
    ...changes,
  });
}

export function machineClaims(now: Date) {
  const seconds = Math.floor(now.getTime() / 1000);
  return {
    type: 'app',
    aud: [AUDIENCE],
    iss: `https://${TEAM}.cloudflareaccess.com`,
    common_name: CLIENT,
    iat: seconds,
    exp: seconds + 60,
    sub: '',
  } as Record<string, unknown>;
}

const encode = (value: string | Uint8Array) =>
  Buffer.from(value).toString('base64url');

export const testKeys: KeySource = async (kid) =>
  kid === 'test-key'
    ? crypto.subtle.exportKey('jwk', (await pair).publicKey)
    : null;

export function claimsFor(runId: number, now: Date) {
  const seconds = Math.floor(now.getTime() / 1000);
  const ref = 'refs/heads/main';
  const workflow = `tutur3u/platform/.github/workflows/type-check.yaml@${ref}`;
  return {
    iss: 'https://token.actions.githubusercontent.com',
    aud: `https://${HOST}`,
    repository: 'tutur3u/platform',
    repository_id: '536896722',
    repository_owner_id: '107694301',
    runner_environment: 'github-hosted',
    workflow_ref: workflow,
    job_workflow_ref: workflow,
    ref,
    event_name: 'push',
    run_id: String(runId),
    run_attempt: '1',
    environment: 'turbo-cache-main',
    iat: seconds,
    nbf: seconds - 5,
    exp: seconds + 300,
  } as Record<string, unknown>;
}

export async function sign(
  claims: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: 'test-key' }
) {
  const input = `${encode(JSON.stringify(header))}.${encode(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign(
    algorithm,
    (await pair).privateKey,
    new TextEncoder().encode(input)
  );
  return `${input}.${encode(new Uint8Array(signature))}`;
}

// One durable state shared by every Worker instance a test starts.
export async function createFixture(
  options: {
    at?: string;
    env?: Partial<Env>;
    budget?: BudgetState | null;
  } = {}
) {
  let clock = new Date(options.at ?? '2026-10-23T00:00:00Z');
  const now = () => clock;
  const bucket = new FakeBucket(now);
  const storage = new FakeStorage();
  if (options.budget !== null)
    await storage.put(BUDGET_STORAGE_KEY, options.budget ?? emptyState(clock));
  let env: Env;
  const { namespace, counter } = createBudgetNamespace(storage, () => env, now);
  env = {
    ARTIFACTS: bucket,
    BUDGET: namespace,
    TURBO_CACHE_MODE: 'read-write',
    TURBO_CACHE_ADMIN_TOKEN_SHA256: await sha256Hex(ADMIN),
    ...options.env,
  };
  const start = () =>
    createHandler({
      deniedUntil: {},
      now,
      keys: testKeys,
      machineKeys: () => testKeys,
    });
  let handle = start();
  const send = (url: string, init: RequestInit & { token?: string } = {}) => {
    const headers = new Headers(init.headers);
    if (init.token) headers.set('authorization', `Bearer ${init.token}`);
    return handle(new Request(url, { ...init, headers }), env);
  };
  const admin = (path: string, body?: unknown, method = 'POST') =>
    send(`https://operator.invalid/admin/${path}`, {
      token: ADMIN,
      ...(body === undefined && method === 'POST'
        ? {}
        : {
            method,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
    });
  return {
    env,
    bucket,
    storage,
    counter,
    now,
    send,
    admin,
    restart: () => {
      handle = start();
    },
    at: (iso: string) => {
      clock = new Date(iso);
    },
    stored: () => storage.get<BudgetState>(BUDGET_STORAGE_KEY),
    put: async (
      runId = RUN,
      body = 'x',
      headers: Record<string, string> = {}
    ) =>
      send(`https://${HOST}${SNAPSHOT}`, {
        method: 'PUT',
        token: await sign(claimsFor(runId, clock)),
        body,
        headers: {
          'content-length': String(body.length),
          'x-artifact-tag': TAG,
          ...headers,
        },
      }),
    get: async (runId = RUN + 500) =>
      send(`https://${HOST}${SNAPSHOT}`, {
        token: await sign(claimsFor(runId, clock)),
      }),
    reset: async () => {
      const expectedSha256 = (await admin('budget')).headers.get(
        'x-budget-snapshot-sha256'
      );
      return admin('fence', { action: 'reset', expectedSha256 });
    },
  };
}
