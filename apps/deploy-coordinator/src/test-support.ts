import { DatabaseSync } from 'node:sqlite';
import {
  type CallContext,
  type Operation,
  runOperation,
} from './environment-service';
import type { EnvironmentName } from './projects';
import { type SqlExec, SqlEnvironmentStore } from './sql-store';
import { type EnvironmentStore, MemoryStore } from './store';
import type { CreateInput, Deployment, Result } from './types';

// SQLite through node:sqlite with the Durable Object `exec` contract that
// counts rows written, weighted per table by the rows each write touches in
// the table and its indexes (see cost.test.ts).
export function meteredSql(weight: Record<string, number>) {
  const db = new DatabaseSync(':memory:');
  const meter = { rows: 0 };
  const sql: SqlExec = {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      const params = bindings as Array<string | number | null>;
      const table = /^\s*(?:INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)/i.exec(
        query
      )?.[1];
      let rows: never[] = [];
      if (statement.columns().length > 0) {
        rows = statement.all(...params) as never[];
        if (table) meter.rows += rows.length * (weight[table] ?? 1);
      } else {
        const { changes } = statement.run(...params);
        if (table) meter.rows += Number(changes) * (weight[table] ?? 1);
      }
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length !== 1) throw new Error('Expected exactly one row');
          return rows[0]!;
        },
      };
    },
  };
  return { sql, meter };
}

export type OpCounts = {
  writeRows: number;
  writeOps: number;
  readOps: number;
  readRows: number;
  transactions: number;
  tablesWritten: string[];
};

// Instrumented SQLite double that records index-weighted rows written, SQL
// read/write statement counts, rows read, transactions and mutated tables.
export function instrumentedSql(weight: Record<string, number>) {
  const db = new DatabaseSync(':memory:');
  const meter = {
    writeRows: 0,
    writeOps: 0,
    readOps: 0,
    readRows: 0,
    transactions: 0,
    tables: new Set<string>(),
  };
  const sql: SqlExec = {
    exec(query, ...bindings) {
      const stmt = db.prepare(query);
      const params = bindings as Array<string | number | null>;
      const table = /^\s*(?:INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)/i.exec(
        query
      )?.[1];
      let rows: never[] = [];
      if (stmt.columns().length > 0) {
        rows = stmt.all(...params) as never[];
        if (table) {
          meter.writeOps += 1;
          if (rows.length > 0) {
            meter.writeRows += rows.length * (weight[table] ?? 1);
            meter.tables.add(table);
          }
        } else if (/^\s*SELECT\b/i.test(query)) {
          meter.readOps += 1;
          meter.readRows += rows.length;
        }
      } else {
        const { changes } = stmt.run(...params);
        if (table) {
          meter.writeOps += 1;
          if (Number(changes) > 0) {
            meter.writeRows += Number(changes) * (weight[table] ?? 1);
            meter.tables.add(table);
          }
        }
      }
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length !== 1) throw new Error('Expected exactly one row');
          return rows[0]!;
        },
      };
    },
  };
  const measure = <T>(work: () => T): { value: T; counts: OpCounts } => {
    const start = { ...meter };
    meter.tables.clear();
    const value = work();
    return {
      value,
      counts: {
        writeRows: meter.writeRows - start.writeRows,
        writeOps: meter.writeOps - start.writeOps,
        readOps: meter.readOps - start.readOps,
        readRows: meter.readRows - start.readRows,
        transactions: meter.transactions - start.transactions,
        tablesWritten: [...meter.tables].sort(),
      },
    };
  };
  return { sql, meter, measure };
}

const ENV_OP_WEIGHT = { deployments: 4, lanes: 1, meta: 1, budget: 1 };
const SEALED_ARTIFACT = {
  kind: 'actions',
  id: 'sealed',
  digest: `sha256:${'a'.repeat(64)}`,
};

export function instrumentedEnv(
  environment: EnvironmentName = 'production',
  project = 'calendar'
) {
  const { sql, meter, measure } = instrumentedSql(ENV_OP_WEIGHT);
  const store = new SqlEnvironmentStore(sql);
  let seq = 0;
  const newId = () =>
    `00000000-0000-4000-8000-${(++seq).toString().padStart(12, '0')}`;
  const transact = <T>(work: () => T): T => {
    meter.transactions += 1;
    return work();
  };
  const attempt = (
    operation: Operation,
    now: number,
    ciIdentity?: CallContext['ciIdentity']
  ) => {
    const { value, counts } = measure(() =>
      runOperation(
        store,
        transact,
        { project, environment, ...(ciIdentity && { ciIdentity }) },
        operation,
        now,
        newId
      )
    );
    return { result: value, counts };
  };
  const run = <T = any>(
    operation: Operation,
    now: number,
    ciIdentity?: CallContext['ciIdentity']
  ) => {
    const { result, counts } = attempt(operation, now, ciIdentity);
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    return { value: result.value as T, counts };
  };
  const createInput = (runId: number, lane = 'default') => ({
    project,
    environment,
    lane,
    kind: 'deploy' as const,
    sha: runId.toString(16).padStart(40, '0'),
    ref: 'refs/heads/production',
    plan: null,
    sourceDeploymentId: null,
    artifact: project === 'upskii' ? SEALED_ARTIFACT : null,
    logsUrl: null,
    actor: 'github:ci',
    runId,
    idempotencyKey: `ci:${runId}:1:${lane}`,
    bodyDigest: `digest-${runId}`,
  });
  const complete = (
    id: string,
    grant: { attemptId: string; epoch: number },
    runId: number,
    outcome: 'succeeded' | 'failed' = 'succeeded'
  ): Operation => ({
    op: 'complete',
    id,
    runId,
    input: { grant, outcome, url: null, artifact: null, failureReason: null },
  });
  const create = (runId: number, now: number) =>
    run<{ deployment: Deployment }>(
      { op: 'create', input: createInput(runId) },
      now
    ).value.deployment;
  const publish = (runId: number, now: number) => {
    const dep = create(runId, now);
    const { grant } = run(
      { op: 'claim', id: dep.id, workerId: 'w', runId },
      now
    ).value;
    run(complete(dep.id, grant, runId), now);
    return dep;
  };
  return { attempt, run, createInput, complete, create, publish };
}

// SQLite through node:sqlite with the Durable Object `exec` contract.
export function nodeSql(): SqlExec {
  const db = new DatabaseSync(':memory:');
  return {
    exec(query, ...bindings) {
      const statement = db.prepare(query);
      const params = bindings as Array<string | number | null>;
      const rows =
        statement.columns().length > 0
          ? (statement.all(...params) as never[])
          : (statement.run(...params), []);
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length !== 1) throw new Error('Expected exactly one row');
          return rows[0]!;
        },
      };
    },
  };
}

export const STORES: Array<[string, () => EnvironmentStore]> = [
  ['memory', () => new MemoryStore()],
  ['sqlite', () => new SqlEnvironmentStore(nodeSql())],
];

export function harness(
  makeStore: () => EnvironmentStore,
  environment: EnvironmentName = 'production',
  project = 'calendar'
) {
  const store = makeStore();
  let counter = 0;
  const newId = () => {
    counter += 1;
    return `00000000-0000-4000-8000-${counter.toString().padStart(12, '0')}`;
  };
  const call = <T = any>(operation: Operation, now: number): T => {
    const result: Result<unknown> = runOperation(
      store,
      (work) => work(),
      { project, environment },
      operation,
      now,
      newId
    );
    if (!result.ok)
      throw Object.assign(new Error(`${result.code}: ${result.message}`), {
        code: result.code,
      });
    return result.value as T;
  };
  const attempt = (operation: Operation, now: number) =>
    runOperation(
      store,
      (work) => work(),
      { project, environment },
      operation,
      now,
      newId
    );
  const deploy = (
    runId: number,
    now: number,
    overrides: Partial<CreateInput> = {}
  ) =>
    call<{ deployment: any; created: boolean }>(
      {
        op: 'create',
        input: {
          project,
          environment,
          lane: 'default',
          kind: 'deploy',
          sha: runId.toString(16).padStart(40, '0'),
          ref: 'refs/heads/production',
          plan: null,
          sourceDeploymentId: null,
          artifact: null,
          logsUrl: null,
          actor: 'github:ci',
          runId,
          idempotencyKey: `ci:${runId}:1:default`,
          bodyDigest: `digest-${runId}`,
          ...overrides,
        },
      },
      now
    ).deployment;
  const claim = (
    id: string,
    now: number,
    workerId = 'worker',
    runId: number | null = null
  ) => call({ op: 'claim', id, workerId, runId }, now);
  const complete = (
    id: string,
    grant: { attemptId: string; epoch: number },
    now: number,
    outcome: 'succeeded' | 'failed' = 'succeeded'
  ) =>
    call(
      {
        op: 'complete',
        id,
        runId: null,
        input: {
          grant,
          outcome,
          url: null,
          artifact: null,
          failureReason: null,
        },
      },
      now
    );
  return { store, call, attempt, deploy, claim, complete };
}

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export const REPOSITORY_ID = '536896722';
export const AUDIENCE = 'tuturuuu-deploy-coordinator';

// A GitHub-shaped OIDC signer with a freshly generated RSA key.
export async function githubSigner(kid = 'test-key') {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const jwk = {
    ...(await crypto.subtle.exportKey('jwk', pair.publicKey)),
    kid,
  };
  const sign = async (
    claims: Record<string, unknown> = {},
    header: Record<string, unknown> = { alg: 'RS256', kid }
  ) => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const payload = {
      iss: 'https://token.actions.githubusercontent.com',
      aud: AUDIENCE,
      exp: nowSeconds + 300,
      nbf: nowSeconds - 5,
      iat: nowSeconds - 5,
      repository: 'tutur3u/platform',
      repository_id: REPOSITORY_ID,
      ref: 'refs/heads/production',
      sha: 'a'.repeat(40),
      run_id: '1000',
      run_attempt: '1',
      event_name: 'push',
      job_workflow_ref:
        'tutur3u/platform/.github/workflows/meet-cloudflare.yaml@refs/heads/production',
      workflow_ref:
        'tutur3u/platform/.github/workflows/meet-cloudflare.yaml@refs/heads/production',
      actor: 'release-bot',
      ...claims,
    };
    const body = `${encode(header)}.${encode(payload)}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      pair.privateKey,
      new TextEncoder().encode(body)
    );
    return `${body}.${Buffer.from(signature).toString('base64url')}`;
  };
  return { jwk, sign };
}
