import type { Upstream } from './ci-cache';
import { githubJson } from './ci-github';
import { githubCache } from './ci-github-cache';

const pullQuery = `query CachedPull($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) { number title url state merged headRefOid }
  }
}`;
const statusQuery = `query CachedCommitStatus($owner: String!, $repo: String!, $sha: GitObjectID!) {
  repository(owner: $owner, name: $repo) {
    object(oid: $sha) { ... on Commit { oid status { state } } }
  }
}`;
const pullSelectors = new Set([
  '.number',
  '.title',
  '.html_url',
  '.state',
  '.merged',
  '.head.sha',
]);
const commitStates: Record<string, string> = {
  EXPECTED: 'pending',
  PENDING: 'pending',
  SUCCESS: 'success',
  FAILURE: 'failure',
  ERROR: 'failure',
};

type GraphData = {
  repository?: {
    pullRequest?: {
      number: number;
      title: string;
      url: string;
      state: string;
      merged: boolean;
      headRefOid: string;
    };
    object?: { oid: string; status: { state: string } | null };
  };
};

export function graphqlProjection(path: string, jq: string | undefined) {
  const pull = /^\/repos\/([^/]+)\/([^/]+)\/pulls\/([1-9][0-9]*)$/u.exec(path);
  const status =
    /^\/repos\/([^/]+)\/([^/]+)\/commits\/([0-9a-f]{40})\/status$/u.exec(path);
  if (pull && jq && pullSelectors.has(jq) && Number(pull[3]) <= 2_147_483_647) {
    return {
      query: pullQuery,
      variables: { owner: pull[1], repo: pull[2], number: Number(pull[3]) },
      project(data: GraphData) {
        const pr = data.repository?.pullRequest;
        if (!pr) return undefined;
        return {
          number: pr.number,
          title: pr.title,
          html_url: pr.url,
          state: pr.state === 'OPEN' ? 'open' : 'closed',
          merged: pr.merged,
          head: { sha: pr.headRefOid },
        };
      },
    };
  }
  if (status && (jq === '.sha' || jq === '.state')) {
    return {
      query: statusQuery,
      variables: { owner: status[1], repo: status[2], sha: status[3] },
      project(data: GraphData) {
        const commit = data.repository?.object;
        if (!commit?.oid) return undefined;
        const state = commit.status
          ? commitStates[commit.status.state]
          : 'pending';
        if (!state) throw new Error('Unexpected GitHub GraphQL commit status.');
        return { sha: commit.oid, state };
      },
    };
  }
  return undefined;
}

export async function readGraphqlProjection(
  projection: NonNullable<ReturnType<typeof graphqlProjection>>,
  ttl: (body: unknown) => number,
  env: NodeJS.ProcessEnv,
  realGh: string,
  fetchImpl: typeof fetch = fetch,
  now?: () => number
) {
  const url = 'https://api.github.com/graphql';
  const body = JSON.stringify({
    query: projection.query,
    variables: projection.variables,
  });
  const graphql =
    (token: () => string): Upstream =>
    async () => {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token()}`,
          'Content-Type': 'application/json',
          'User-Agent': 'ttr-ci',
        },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });
      const headers = response.headers;
      if (!response.ok) return { status: response.status, headers };
      const payload = (await githubJson(response)) as {
        data?: GraphData;
        errors?: { type?: string }[];
      };
      if (payload.errors?.length) {
        const rateLimited = payload.errors.some(
          (error) => error.type === 'RATE_LIMITED'
        );
        const missing = payload.errors.every(
          (error) => error.type === 'NOT_FOUND'
        );
        return { status: rateLimited ? 429 : missing ? 404 : 422, headers };
      }
      const projected = payload.data && projection.project(payload.data);
      return { status: projected ? 200 : 404, headers, body: projected };
    };
  return githubCache({ env, realGh, graphql, now }).get(body, url, { ttl });
}
