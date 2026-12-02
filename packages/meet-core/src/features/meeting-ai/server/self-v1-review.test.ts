import { expect, it, vi } from 'vitest';
import { readSelfReview } from './self-v1-review';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/ai/meetings/gemini', () => ({}));
vi.mock('./access', () => ({}));
vi.mock('./self-v1-reads', () => ({
  listSelfSegments: async () => [],
  listSelfCoverage: async () => [
    { account_id: 'speaker', coverage: 'contributing' },
  ],
  readSelfNotes: async () => null,
  readSelfRoster: async () => new Map([['speaker', 'Speaker']]),
}));

it.each([
  { canManage: false, transcriptionCostUsd: 0, notesCostUsd: 0 },
  { canManage: true, transcriptionCostUsd: 0.12, notesCostUsd: 0.34 },
])(
  'projects review costs with canManage=$canManage',
  async ({ canManage, transcriptionCostUsd, notesCostUsd }) => {
    const db = {
      from: vi.fn(() => ({
        select: () => ({
          in: () => ({ eq: async () => ({ count: 1, error: null }) }),
        }),
      })),
    };
    const result = await readSelfReview(
      db as never,
      [
        {
          id: 'session',
          user_id: 'speaker',
          created_at: '2026-12-02T00:00:00Z',
          ended_at: null,
          notes_started_at: null,
          cost_settled_usd: 0.12,
          notes_cost_usd: 0.34,
        },
      ],
      'reader',
      canManage
    );

    expect(result).toMatchObject({
      sessions: [{ id: 'session', notes_cost_usd: canManage ? 0.34 : null }],
      transcriptionCostUsd,
      notesCostUsd,
      unpricedRequests: canManage ? 1 : 0,
    });
    expect(db.from).toHaveBeenCalledTimes(canManage ? 1 : 0);
  }
);
