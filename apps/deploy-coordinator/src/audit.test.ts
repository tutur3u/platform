// The audit link on a deployment row: which OIDC token (by digest only),
// which published commit and which GitHub run.
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { runOperation } from './environment-service';
import { handle, resetExhaustedForTests, type RouterEnv } from './http';
import { SqlEnvironmentStore } from './sql-store';
import { AUDIENCE, githubSigner, nodeSql, REPOSITORY_ID } from './test-support';

const ROOT = 'tutur3u/platform/.github/workflows';
const TIP = 'a'.repeat(40);
const PUBLISHED = 'b'.repeat(40);
const PATH = '/v1/projects/database/environments/production';

let signer: Awaited<ReturnType<typeof githubSigner>>;
beforeAll(async () => {
  signer = await githubSigner();
});

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function coordinator() {
  resetExhaustedForTests();
  const sql = nodeSql();
  const store = new SqlEnvironmentStore(sql);
  const env: RouterEnv = {
    enabled: true,
    upskiiEnabled: false,
    ciEnabled: false,
    audience: AUDIENCE,
    repositoryId: REPOSITORY_ID,
    operatorToken: 'operator-secret-'.repeat(4),
    keys: async () => signer.jwk,
    now: Date.now,
    call: async (_name, context, operation) =>
      runOperation(
        store,
        (work) => work(),
        context,
        operation,
        Date.now(),
        () => crypto.randomUUID()
      ),
    ciCall: async () => {
      throw new Error('unused');
    },
  };
  const post = async (path: string, token: string, body: unknown) => {
    const response = await handle(
      new Request(`https://coordinator.test${PATH}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
      env
    );
    return (await response.json()) as any;
  };
  const rows = () =>
    sql
      .exec<{ data: string }>('SELECT data FROM deployments')
      .toArray()
      .map((row) => row.data);
  return { post, rows };
}

// One fresh token per request, as the CI client mints them.
let minted = 0;
const token = (event: 'workflow_run' | 'push' = 'workflow_run') => {
  minted += 1;
  const ref = `refs/heads/${event === 'push' ? 'production' : 'main'}`;
  const workflow = `${ROOT}/supabase-production.yaml@${ref}`;
  return signer.sign({
    jti: `token-${minted}`,
    ref,
    sha: TIP,
    run_id: '4242',
    event_name: event,
    job_workflow_ref: workflow,
    workflow_ref: workflow,
    environment: 'supabase-production-migrations',
  });
};

async function publish(artifact: unknown) {
  const { post, rows } = coordinator();
  const tokens = [await token(), await token(), await token()];
  const created = await post('/deployments', tokens[0]!, {});
  const id = created.deployment.id;
  const registered = JSON.parse(rows()[0]!).audit;
  const claimed = await post(`/deployments/${id}/claim`, tokens[1]!, {
    workerId: '4242:1:deploy',
  });
  const completed = await post(`/deployments/${id}/complete`, tokens[2]!, {
    grant: claimed.grant,
    outcome: 'succeeded',
    url: null,
    artifact,
    failureReason: null,
  });
  return { tokens, registered, completed, rows: rows() };
}

describe('deployment audit link', () => {
  it('joins the token digest, the published commit and the run', async () => {
    const { tokens, registered, completed, rows } = await publish({
      kind: 'commit',
      id: PUBLISHED,
    });
    expect(completed.status).toBe('succeeded');
    // A workflow_run token names the main tip, not the commit it publishes.
    expect(registered).toEqual({
      tokenSha256: sha256(tokens[0]!),
      publishedSha: null,
      runId: 4242,
    });
    const row = JSON.parse(rows[0]!);
    expect(row.sha).toBe(TIP);
    expect(row.audit).toEqual({
      tokenSha256: sha256(tokens[2]!),
      publishedSha: PUBLISHED,
      runId: 4242,
    });
  });

  it('never stores a raw token or its signature', async () => {
    const { tokens, rows } = await publish({ kind: 'commit', id: PUBLISHED });
    expect(rows[0]).toContain('tokenSha256');
    for (const raw of tokens)
      for (const part of [raw, ...raw.split('.').slice(1)])
        expect(rows.join()).not.toContain(part);
  });

  it('refuses a published commit that is not a commit sha', async () => {
    const { completed, rows } = await publish({ kind: 'commit', id: 'main' });
    expect(completed.error).toBe('INVALID_INPUT');
    expect(JSON.parse(rows[0]!).status).toBe('publishing');
  });

  it('names the token commit when the token event publishes it', async () => {
    const { post, rows } = coordinator();
    const pushed = await token('push');
    await post('/deployments', pushed, {});
    expect(JSON.parse(rows()[0]!).audit).toEqual({
      tokenSha256: sha256(pushed),
      publishedSha: TIP,
      runId: 4242,
    });
  });
});
