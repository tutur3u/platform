const counts = {
  ahead: [1, 0],
  behind: [0, 1],
  identical: [0, 0],
  diverged: [1, 1],
};

// Keep the cap literal independent of the reader so a higher cap cannot move the fixtures.
const cap = 1024 * 1024;
export const refusedCompareFixtures = [
  {
    name: 'HTTP 206 with an otherwise admissible summary',
    response: (body) => Response.json(body, { status: 206 }),
    error: /HTTP 206/u,
  },
  {
    name: 'declared page-2 body over 1 MiB',
    response: (body) =>
      Response.json(body, {
        headers: { 'content-length': String(cap + 1) },
      }),
    error: /response exceeded budget/u,
  },
  {
    name: 'streamed page-2 body over 1 MiB',
    response: (body) => {
      const json = JSON.stringify({ ...body, padding: 'x'.repeat(cap) });
      const chunks = [
        Buffer.from(json.slice(0, cap)),
        Buffer.from(json.slice(cap)),
      ];
      const stream = new ReadableStream({
        pull(controller) {
          if (chunks.length) controller.enqueue(chunks.shift());
          else controller.close();
        },
      });
      return new Response(stream);
    },
    error: /response exceeded budget/u,
  },
  {
    name: 'explicitly out-of-range page',
    response: () =>
      Response.json({ message: 'Page out of range' }, { status: 422 }),
    error: /HTTP 422/u,
  },
];

const alternate = 'e'.repeat(40);

export function comparisonFor(url, status, fields = {}) {
  const [base, head] = new URL(url).pathname.split('/').at(-1).split('...');
  const [defaultAhead, defaultBehind] = counts[status] ?? [];
  const { ahead_by = defaultAhead, behind_by = defaultBehind } = fields;
  const merge = {
    ahead: base,
    identical: base,
    behind: head === 'main' ? alternate : head,
    diverged: alternate,
  }[status];
  return {
    status,
    ahead_by,
    behind_by,
    total_commits: ahead_by,
    base_commit: { sha: base },
    merge_base_commit: { sha: merge },
    commits:
      ahead_by > 1
        ? [{ sha: ahead_by === 2 && head !== 'main' ? head : 'f'.repeat(40) }]
        : [],
    ...fields,
  };
}

export const contradictions = [
  [
    'contradictory total_commits',
    (summary) => ({
      ...summary,
      total_commits: summary.total_commits === 0 ? 1 : 0,
    }),
  ],
  ['missing total_commits', ({ total_commits: _total, ...summary }) => summary],
  ['missing base_commit', ({ base_commit: _base, ...summary }) => summary],
  [
    'missing merge_base_commit',
    ({ merge_base_commit: _merge, ...summary }) => summary,
  ],
  ['missing commits page', ({ commits: _commits, ...summary }) => summary],
  [
    'wrong base SHA',
    (summary) => ({ ...summary, base_commit: { sha: 'c'.repeat(40) } }),
  ],
];
