// GitHub reads and the one write (a commit status) of the merge verdict.
import securityPaths from './security-paths.js';

const { classifyReview, maxListedFiles } = securityPaths;
const ACTIONS_APP_ID = 15368;
const MAX_PAGES = 10;
const BATCH = 8;
const OID = /^[0-9a-f]{40}$/u;

const suites = (
  after
) => `checkSuites(first: 100, after: ${after ? JSON.stringify(after) : 'null'}, filterBy: { appId: ${ACTIONS_APP_ID} }) {
  pageInfo { hasNextPage endCursor }
  nodes {
    databaseId status conclusion createdAt branch { name }
    workflowRun { event runNumber workflow { name resourcePath } }
  }
}`;

const overviewQuery = (files, doorHistory) => `query(
  $owner: String!, $name: String!, $after: String, $context: String!, $door: String!
  ${files.map((_, index) => `$v${index}: String!`).join(' ')}
) {
  rateLimit { remaining }
  repository(owner: $owner, name: $name) {
    ${files.map((_, index) => `v${index}: object(expression: $v${index}) { oid }`).join(' ')}
    ref(qualifiedName: $door) { target { ... on Commit {
      history(first: ${doorHistory}) { nodes { oid message committedDate } }
    } } }
    pullRequests(states: OPEN, baseRefName: "main", first: 50, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number isDraft isCrossRepository headRefName headRefOid
        author { login }
        labels(first: 50) { nodes { name } }
        timelineItems(last: 1, itemTypes: [BASE_REF_CHANGED_EVENT, AUTOMATIC_BASE_CHANGE_SUCCEEDED_EVENT]) {
          nodes {
            ... on BaseRefChangedEvent { createdAt }
            ... on AutomaticBaseChangeSucceededEvent { createdAt }
          }
        }
        commits(last: 1) { nodes { commit {
          oid
          status { context(name: $context) { state description } }
          associatedPullRequests(first: 20) { nodes {
            number state baseRefName headRefOid isCrossRepository
          } }
        } } }
      }
    }
    mergeQueue(branch: "main") { entries(first: 20) { nodes {
      pullRequest { number }
      headCommit { oid status { context(name: $context) { state description } } }
    } } }
  }
}`;

// Another pull request of this repository with the same head mixes its runs
// in when it is open, or ever had another base. Runs of forks name no branch,
// so any other fork's pull request with the same head mixes its runs in.
export const sharesCommit = (node, commit) =>
  (commit?.associatedPullRequests.nodes ?? []).some(
    (other) =>
      other.number !== node.number &&
      other.headRefOid === node.headRefOid &&
      (node.isCrossRepository
        ? other.isCrossRepository
        : !other.isCrossRepository &&
          (other.state === 'OPEN' || other.baseRefName !== 'main'))
  );

function pullFrom(node) {
  // The commit list can lag behind a new head.
  const last = node.commits.nodes[0]?.commit;
  const commit = last?.oid === node.headRefOid ? last : null;
  const baseChanged = node.timelineItems.nodes[0]?.createdAt;
  return {
    number: node.number,
    draft: node.isDraft,
    fork: node.isCrossRepository,
    branch: node.headRefName,
    author: node.author?.login ?? null,
    labels: node.labels.nodes.map((label) => label.name),
    oid: node.headRefOid,
    baseChangedAt: baseChanged ? Date.parse(baseChanged) : null,
    shared: sharesCommit(node, commit),
    current: commit?.status?.context ?? null,
  };
}

const runFrom = (node) => ({
  suite: node.databaseId,
  status: node.status,
  conclusion: node.conclusion,
  createdAt: node.createdAt,
  branch: node.branch?.name ?? null,
  event: node.workflowRun.event,
  number: node.workflowRun.runNumber,
  name: node.workflowRun.workflow.name,
  file: node.workflowRun.workflow.resourcePath.split('/').at(-1),
});

export function client({ token, repository, fetchImpl = fetch }) {
  const [owner, name] = repository.split('/');
  async function request(path, body) {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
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
  async function readSuites(items) {
    const { repository: commits } = await graphql(
      `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
        ${items.map(({ oid, after }, index) => `c${index}: object(oid: "${oid}") { ... on Commit { ${suites(after)} } }`).join('\n')}
      } }`,
      { owner, name }
    );
    return items.map((item, index) => {
      if (!commits[`c${index}`]) throw new Error('Commit was not found');
      return commits[`c${index}`].checkSuites;
    });
  }
  async function newestCheck(oid, check) {
    const { check_runs: checks } = await request(
      `/repos/${repository}/commits/${oid}/check-runs?check_name=${encodeURIComponent(check)}&app_id=${ACTIONS_APP_ID}&filter=all&per_page=100`
    );
    if (checks.length >= 100) throw new Error(`Too many ${check} checks`);
    return checks.sort((a, b) => b.id - a.id)[0] ?? null;
  }
  async function hasSensitiveFiles(number) {
    const paths = [];
    for (let page = 1; page <= maxListedFiles / 100; page += 1) {
      const files = await request(
        `/repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`
      );
      for (const file of files)
        paths.push(...[file.filename, file.previous_filename].filter(Boolean));
      if (files.length < 100) return classifyReview(paths).required;
    }
    return true;
  }

  return {
    /** Open pull requests to main, queue entries under test and the door log. */
    async overview({ context, doorRef, doorHistory, files }) {
      const pulls = [];
      const query = overviewQuery(files, doorHistory);
      const variables = {
        owner,
        name,
        context,
        door: doorRef,
        ...Object.fromEntries(
          files.map((path, index) => [`v${index}`, `refs/heads/main:${path}`])
        ),
      };
      let after = null;
      let first;
      do {
        const data = await graphql(query, { ...variables, after });
        first ??= data;
        const page = data.repository.pullRequests;
        pulls.push(...page.nodes.map(pullFrom));
        after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
      } while (after);
      const { repository: main } = first;
      return {
        remaining: first.rateLimit.remaining,
        blobs: files.map((_, index) => main[`v${index}`]?.oid ?? null),
        doorMarkers: main.ref?.target?.history?.nodes ?? [],
        pulls,
        entries: (main.mergeQueue?.entries.nodes ?? [])
          .filter((entry) => entry.headCommit)
          .map((entry) => ({
            number: entry.pullRequest?.number,
            oid: entry.headCommit.oid,
            current: entry.headCommit.status?.context ?? null,
          })),
      };
    },

    /**
     * Map of commit to its Actions runs, all pages read, or to null when they
     * could not be read. Fails only when no commit could be read.
     */
    async runs(oids) {
      const found = new Map();
      const unique = [...new Set(oids)];
      for (const oid of unique)
        if (!OID.test(oid)) throw new Error('Not a full commit SHA');
      let wanted = unique.map((oid) => ({ oid, after: null, page: 1 }));
      let lastError;
      while (wanted.length > 0) {
        const batch = wanted.splice(0, BATCH);
        let pages;
        try {
          pages = await readSuites(batch);
        } catch {
          // One commit must not spoil the others, so ask for each alone.
          pages = [];
          for (const item of batch)
            pages.push(
              await readSuites([item]).then(
                ([page]) => page,
                (error) => {
                  lastError = error;
                  return null;
                }
              )
            );
        }
        for (const [index, item] of batch.entries()) {
          const page = pages[index];
          const more = page?.pageInfo.hasNextPage;
          if (!page || (more && item.page >= MAX_PAGES)) {
            found.set(item.oid, null);
            continue;
          }
          const runs = found.get(item.oid) ?? [];
          runs.push(
            ...page.nodes.filter((node) => node.workflowRun).map(runFrom)
          );
          found.set(item.oid, runs);
          if (more)
            wanted.push({
              oid: item.oid,
              after: page.pageInfo.endCursor,
              page: item.page + 1,
            });
        }
      }
      if (lastError && [...found.values()].every((runs) => runs === null))
        throw lastError;
      return found;
    },

    /** IDs of the commit's check suites that hold a check with this name. */
    async suitesWithCheck(oid, check) {
      const ids = new Set();
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const { check_runs: checks } = await request(
          `/repos/${repository}/commits/${oid}/check-runs?check_name=${encodeURIComponent(check)}&app_id=${ACTIONS_APP_ID}&filter=all&per_page=100&page=${page}`
        );
        for (const item of checks)
          if (item.name === check) ids.add(item.check_suite.id);
        if (checks.length < 100) return ids;
      }
      throw new Error(`Too many check runs on ${oid}`);
    },

    /** Input of evaluateSecurityReview. `exempt`: the only reviewer's own. */
    async securityReview(pull, checkName, exempt) {
      const check = await newestCheck(pull.oid, checkName);
      return {
        check,
        sensitive: !check && !exempt && (await hasSensitiveFiles(pull.number)),
      };
    },

    async verdictRuns() {
      const { workflow_runs: runs } = await request(
        `/repos/${repository}/actions/workflows/merge-verdict.yaml/runs?branch=main&per_page=30`
      );
      return runs;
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
