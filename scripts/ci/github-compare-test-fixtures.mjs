const counts = {
  ahead: [1, 0],
  behind: [0, 1],
  identical: [0, 0],
  diverged: [1, 1],
};

export function compareSummary(status, fields = {}) {
  const [ahead_by, behind_by] = counts[status] ?? [];
  return { status, ahead_by, behind_by, ...fields };
}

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
