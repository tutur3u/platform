import { describe, expect, it, vi } from 'vitest';
import {
  createCloudflareReader,
  parseDeployments,
  parseScripts,
  parseVersions,
  readCloudflareConfig,
} from './cloudflare';
import {
  createGitHubReader,
  parseCommitFacts,
  parseRunGates,
  parseWorkflowRuns,
} from './github';

const ACCOUNT = 'a'.repeat(32);

describe('GitHub parsing', () => {
  it('reads commit facts and falls back to the git author name', () => {
    expect(
      parseCommitFacts({
        commit: { message: 'feat: one\n\nbody', author: { name: 'Name' } },
        author: {
          login: 'octo',
          avatar_url: 'https://avatars.githubusercontent.com/u/1',
        },
      })
    ).toEqual({
      message: 'feat: one',
      author: {
        login: 'octo',
        avatarUrl: 'https://avatars.githubusercontent.com/u/1',
      },
    });
    expect(
      parseCommitFacts({
        commit: { message: 'x', author: { name: 'Name' } },
        author: null,
      })?.author
    ).toEqual({ login: 'Name', avatarUrl: null });
    expect(parseCommitFacts(null)).toBeNull();
  });

  it('keeps only push-style runs and only first-party URLs', () => {
    const runs = parseWorkflowRuns({
      workflow_runs: [
        {
          id: 1,
          event: 'push',
          status: 'completed',
          conclusion: 'success',
          head_sha: 'b'.repeat(40),
          head_branch: 'main',
          head_commit: { message: 'm' },
          actor: { login: 'a', avatar_url: 'https://evil.example/a.png' },
          html_url: 'https://evil.example/run',
          created_at: '2026-12-16T00:00:00Z',
          run_started_at: '2026-12-16T00:00:20Z',
          updated_at: '2026-12-16T00:01:00Z',
        },
        { id: 2, event: 'pull_request', created_at: '2026-12-16T00:00:00Z' },
        { id: 'x', created_at: '2026-12-16T00:00:00Z' },
        { id: 3, event: 'push', head_sha: 'not-a-sha', created_at: 'bad' },
      ],
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      id: 1,
      url: null,
      author: { login: 'a', avatarUrl: null },
      triggeredAt: Date.parse('2026-12-16T00:00:00Z'),
      startedAt: Date.parse('2026-12-16T00:00:20Z'),
    });
    expect(parseWorkflowRuns({})).toEqual([]);
  });

  it('maps jobs to gates and reports truncation', () => {
    const gates = parseRunGates({
      total_count: 101,
      jobs: [
        { name: 'build', status: 'completed', conclusion: 'success' },
        { name: 'smoke', status: 'completed', conclusion: 'failure' },
        { name: 'deploy', status: 'in_progress', conclusion: null },
        { name: 'approve', status: 'waiting', conclusion: null },
        { name: 'skip', status: 'completed', conclusion: 'skipped' },
      ],
    });
    expect(gates).toMatchObject({ available: true, truncated: true });
    expect(gates.available && gates.gates.map((gate) => gate.state)).toEqual([
      'passed',
      'failed',
      'running',
      'pending',
      'skipped',
    ]);
    expect(parseRunGates({})).toEqual({ available: false });
  });

  it('sends the token, never builds a path from an unchecked value and degrades to null', async () => {
    const fetcher = vi.fn<
      (url: string, init?: RequestInit) => Promise<Response>
    >(async () => Response.json({ workflow_runs: [] }));
    const github = createGitHubReader({ fetcher, token: 'read-token' });
    expect(await github.commit('../../x')).toBeNull();
    expect(await github.workflowRuns('../secrets.yaml', 5)).toBeNull();
    expect(await github.runGates(-1)).toEqual({ available: false });
    expect(fetcher).not.toHaveBeenCalled();

    expect(await github.workflowRuns('desktop-beta.yaml', 5)).toEqual([]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(
      'https://api.github.com/repos/tutur3u/platform/actions/workflows/desktop-beta.yaml/runs?per_page=5&exclude_pull_requests=true'
    );
    const headers = (init?.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer read-token');
    expect(init?.method ?? 'GET').toBe('GET');

    fetcher.mockResolvedValueOnce(new Response('nope', { status: 403 }));
    expect(await github.workflowRuns('desktop-beta.yaml', 5)).toBeNull();
    fetcher.mockRejectedValueOnce(new TypeError('offline'));
    expect(await github.commit('c'.repeat(40))).toBeNull();
  });
});

describe('Cloudflare parsing', () => {
  it('needs both a well-formed account id and a token', () => {
    expect(readCloudflareConfig({})).toBeNull();
    expect(
      readCloudflareConfig({
        DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID: 'short',
        DEPLOYMENTS_CLOUDFLARE_READ_TOKEN: 't',
      })
    ).toBeNull();
    expect(
      readCloudflareConfig({
        DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
        DEPLOYMENTS_CLOUDFLARE_READ_TOKEN: ' t ',
      })
    ).toEqual({ accountId: ACCOUNT, token: 't' });
  });

  it('lists every account Worker newest first and drops invalid names', () => {
    expect(
      parseScripts({
        success: true,
        result: [
          { id: 'tuturuuu-old', modified_on: '2026-01-01T00:00:00Z' },
          { id: 'someone-else', modified_on: '2026-12-01T00:00:00Z' },
          { id: 'tuturuuu-new', modified_on: '2026-12-15T00:00:00Z' },
          { id: '../tokens', modified_on: '2026-12-16T00:00:00Z' },
        ],
      })
    ).toEqual(['tuturuuu-new', 'someone-else', 'tuturuuu-old']);
    expect(parseScripts({ success: false, result: [] })).toBeNull();
  });

  it('reads the dominant version and drops the e-mail domain', () => {
    expect(
      parseDeployments('tuturuuu-mail', {
        success: true,
        result: {
          deployments: [
            {
              id: 'd1',
              created_on: '2026-12-16T00:00:00Z',
              author_email: 'person@example.com',
              annotations: {
                'workers/triggered_by': 'rollback',
                'workers/message': 'm',
              },
              versions: [
                { version_id: 'v-small', percentage: 10 },
                { version_id: 'v-big', percentage: 90 },
              ],
            },
            { id: 'bad' },
          ],
        },
      })
    ).toEqual([
      {
        script: 'tuturuuu-mail',
        id: 'd1',
        createdAt: Date.parse('2026-12-16T00:00:00Z'),
        trigger: 'rollback',
        message: 'm',
        author: 'person',
        versionId: 'v-big',
        versionPercent: 90,
      },
    ]);
  });

  it('reads the commit SHA from each version message', () => {
    const sha = 'c'.repeat(40);
    expect(
      parseVersions('tuturuuu-mail', {
        success: true,
        result: {
          items: [
            {
              id: 'v1',
              metadata: {
                created_on: '2026-12-16T00:00:00Z',
                author_email: 'person@example.com',
              },
              annotations: {
                'workers/message': sha,
                'workers/triggered_by': 'version_upload',
              },
            },
            { id: 'v2', metadata: { created_on: '2026-12-15T00:00:00Z' } },
            { id: 'bad' },
          ],
        },
      })
    ).toEqual([
      {
        script: 'tuturuuu-mail',
        id: 'v1',
        createdAt: Date.parse('2026-12-16T00:00:00Z'),
        sha,
        trigger: 'version_upload',
        author: 'person',
      },
      {
        script: 'tuturuuu-mail',
        id: 'v2',
        createdAt: Date.parse('2026-12-15T00:00:00Z'),
        sha: null,
        trigger: null,
        author: null,
      },
    ]);
    expect(parseVersions('tuturuuu-mail', { success: false })).toBeNull();
  });

  it('reports the failing read with its status and Cloudflare error code', async () => {
    const cloudflare = createCloudflareReader(
      { accountId: ACCOUNT, token: 'read' },
      async () =>
        Response.json(
          { success: false, errors: [{ code: 10000, message: 'auth' }] },
          { status: 403 }
        )
    );
    expect(await cloudflare.scripts()).toBeNull();
    expect(await cloudflare.deployments('tuturuuu-mail')).toBeNull();
    expect(cloudflare.errors()).toEqual([
      'scripts:http_403:10000',
      'deployments:http_403:10000',
    ]);
  });

  it('reads only with GET under the configured account and refuses foreign script names', async () => {
    const fetcher = vi.fn<
      (url: string, init?: RequestInit) => Promise<Response>
    >(async () =>
      Response.json({ success: true, result: { deployments: [] } })
    );
    const cloudflare = createCloudflareReader(
      { accountId: ACCOUNT, token: 'read' },
      fetcher
    );
    expect(await cloudflare.deployments('../../tokens')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await cloudflare.deployments('tuturuuu-mail')).toEqual([]);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/tuturuuu-mail/deployments`
    );
    expect(init?.method ?? 'GET').toBe('GET');
  });
});
