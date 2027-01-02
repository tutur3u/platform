// GitHub reads and the one write (a commit status) of the merge verdict.
const ACTIONS_APP_ID = 15368;
const MAX_PAGES = 10;
const BATCH = 5;
const OID = /^[0-9a-f]{40}$/u;

const SUITES = `checkSuites(first: 100, after: $AFTER, filterBy: { appId: ${ACTIONS_APP_ID} }) {
  pageInfo { hasNextPage endCursor }
  nodes { databaseId status conclusion workflowRun { event runNumber workflow { name resourcePath } } }
}`;

const suites = (after) =>
  SUITES.replace('$AFTER', after ? JSON.stringify(after) : 'null');

export function client({
  token,
  repository,
  fetchImpl = fetch,
  api = 'https://api.github.com',
}) {
  const [owner, name] = repository.split('/');
  async function request(path, body) {
    const response = await fetchImpl(`${api}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        ...(body && { 'content-type': 'application/json' }),
        'user-agent': 'merge-verdict',
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  }
  async function graphql(query, variables = {}) {
    const answer = await request('/graphql', { query, variables });
    if (answer.errors?.length || !answer.data?.repository)
      throw new Error(
        `GitHub query failed: ${answer.errors?.[0]?.message ?? 'no data'}`
      );
    return answer.data;
  }

  return {
    /** Open pull requests to main, queue entries under test and the door. */
    async overview({ context, doorRef, versionPaths }) {
      const pulls = [];
      let after = null;
      let first;
      do {
        const data = await graphql(
          `query($owner: String!, $name: String!, $after: String, $context: String!, $door: String!, ${versionPaths.map((_, index) => `$v${index}: String!`).join(', ')}) {
            rateLimit { remaining }
            repository(owner: $owner, name: $name) {
              ${versionPaths.map((_, index) => `v${index}: object(expression: $v${index}) { oid }`).join(' ')}
              ref(qualifiedName: $door) { target { oid ... on Commit { message committedDate } } }
              pullRequests(states: OPEN, baseRefName: "main", first: 50, after: $after) {
                pageInfo { hasNextPage endCursor }
                nodes {
                  number isDraft headRefOid labels(first: 50) { nodes { name } }
                  commits(last: 1) { nodes { commit { oid status { context(name: $context) { state description } } } } }
                }
              }
              mergeQueue(branch: "main") {
                entries(first: 20) { nodes {
                  pullRequest { number }
                  headCommit { oid status { context(name: $context) { state description } } }
                } }
              }
            }
          }`,
          {
            owner,
            name,
            after,
            context,
            door: doorRef,
            ...Object.fromEntries(
              versionPaths.map((path, index) => [
                `v${index}`,
                `refs/heads/main:${path}`,
              ])
            ),
          }
        );
        first ??= data;
        const page = data.repository.pullRequests;
        for (const node of page.nodes) {
          const commit = node.commits.nodes[0]?.commit;
          pulls.push({
            number: node.number,
            draft: node.isDraft,
            labels: node.labels.nodes.map((label) => label.name),
            oid: node.headRefOid,
            // The commit list can lag behind a new head.
            current:
              commit?.oid === node.headRefOid ? commit.status?.context : null,
          });
        }
        after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
      } while (after);
      const target = first.repository.ref?.target;
      return {
        remaining: first.rateLimit.remaining,
        version: versionPaths
          .map((_, index) => first.repository[`v${index}`]?.oid)
          .join(' '),
        door: target?.message === undefined ? null : target,
        pulls,
        entries: (first.repository.mergeQueue?.entries.nodes ?? [])
          .filter((entry) => entry.headCommit)
          .map((entry) => ({
            number: entry.pullRequest?.number,
            oid: entry.headCommit.oid,
            current: entry.headCommit.status?.context,
          })),
      };
    },

    /** Map of commit to its Actions runs, all pages read. */
    async runs(oids) {
      const found = new Map();
      const unique = [...new Set(oids)];
      for (const oid of unique)
        if (!OID.test(oid)) throw new Error('Not a full commit SHA');
      let wanted = unique.map((oid) => ({ oid, after: null, page: 1 }));
      while (wanted.length > 0) {
        const batch = wanted.splice(0, BATCH);
        const data = await graphql(
          `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
            ${batch.map(({ oid, after }, index) => `c${index}: object(oid: "${oid}") { ... on Commit { ${suites(after)} } }`).join('\n')}
          } }`,
          { owner, name }
        );
        batch.forEach((item, index) => {
          const commit = data.repository[`c${index}`];
          if (!commit) throw new Error(`Commit ${item.oid} was not found`);
          if (item.page === 1) found.set(item.oid, []);
          for (const node of commit.checkSuites.nodes) {
            if (!node.workflowRun) continue;
            found.get(item.oid).push({
              suite: node.databaseId,
              status: node.status,
              conclusion: node.conclusion,
              event: node.workflowRun.event,
              number: node.workflowRun.runNumber,
              name: node.workflowRun.workflow.name,
              file: node.workflowRun.workflow.resourcePath.split('/').at(-1),
            });
          }
          const { hasNextPage, endCursor } = commit.checkSuites.pageInfo;
          if (!hasNextPage) return;
          if (item.page >= MAX_PAGES)
            throw new Error(`Too many check suites on ${item.oid}`);
          wanted.push({ oid: item.oid, after: endCursor, page: item.page + 1 });
        });
      }
      return found;
    },

    /** IDs of the commit's check suites that hold a check with this name. */
    async suitesWithCheck(oid, check) {
      if (!OID.test(oid)) throw new Error('Not a full commit SHA');
      const ids = new Set();
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const { check_runs: checks } = await request(
          `/repos/${repository}/commits/${oid}/check-runs?check_name=${encodeURIComponent(check)}&filter=all&per_page=100&page=${page}`
        );
        for (const item of checks)
          if (item.name === check && item.app?.id === ACTIONS_APP_ID)
            ids.add(item.check_suite.id);
        if (checks.length < 100) return ids;
      }
      throw new Error(`Too many check runs on ${oid}`);
    },

    async post(oid, context, { state, description }, url) {
      if (!OID.test(oid)) throw new Error('Not a full commit SHA');
      await request(`/repos/${repository}/statuses/${oid}`, {
        state: state.toLowerCase(),
        context,
        description,
        target_url: url,
      });
    },
  };
}
