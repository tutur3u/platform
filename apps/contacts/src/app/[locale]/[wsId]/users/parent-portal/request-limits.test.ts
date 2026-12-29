import { beforeEach, describe, expect, it, vi } from 'vitest';

const { json } = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock('@tuturuuu/internal-api/client', () => ({
  encodePathSegment: (value: string) => value,
  getInternalApiClient: () => ({ json }),
}));

import { readAppTargets } from '../../reports/parent-app-api';
import { publishToFamilies } from './class-api';

const bodies = () =>
  json.mock.calls.map(([, options]) => JSON.parse(options.body));

describe('parent portal request limits', () => {
  beforeEach(() => {
    json.mockReset();
  });

  it('asks about a hundred reports at a time', async () => {
    json.mockImplementation(async (_path, { body }) => JSON.parse(body));
    const items = Array.from({ length: 230 }, (_, index) => ({
      kind: 'daily' as const,
      id: `post-${index}`,
      contactId: 'sam',
    }));
    expect(await readAppTargets('ws', items)).toEqual(items);
    expect(bodies().map((body) => body.items.length)).toEqual([100, 100, 30]);
  });

  const family = (verificationId: string, count: number) => ({
    verificationId,
    items: Array.from({ length: count }, (_, index) => ({
      kind: 'report' as const,
      source_id: `${verificationId}-${index}`,
      digest: 'd',
    })),
  });
  const receipt = (round: number) => ({
    releaseId: `release-${round}`,
    version: 'v',
  });
  /** Answers every request, refusing the rounds in `refused`. */
  const answerRounds = (...refused: number[]) => {
    let round = 0;
    json.mockImplementation(async (_path, { body }) => {
      round += 1;
      return {
        results: JSON.parse(body).families.map(
          (sent: { verificationId: string; items: unknown[] }) => ({
            verificationId: sent.verificationId,
            ...(refused.includes(round)
              ? { error: 'preview_stale' }
              : { published: sent.items.length, added: [receipt(round)] }),
          })
        ),
      };
    });
  };
  const publish = (...families: ReturnType<typeof family>[]) =>
    publishToFamilies('ws', families, false, () => undefined);

  it('publishes the rest of a long list after its first hundred', async () => {
    answerRounds();
    expect(await publish(family('sam', 130), family('mia', 2))).toEqual([
      {
        verificationId: 'sam',
        published: 130,
        added: [receipt(1), receipt(2)],
      },
      { verificationId: 'mia', published: 2, added: [receipt(1)] },
    ]);
    expect(
      bodies().map((body) =>
        body.families.map(({ items }: { items: unknown[] }) => items.length)
      )
    ).toEqual([[100, 2], [30]]);
  });

  it.each([
    [1, 30, 2],
    [2, 100, 1],
  ])(
    'keeps what was sent when round %i is refused',
    async (refused, published, sent) => {
      answerRounds(refused);
      expect(await publish(family('sam', 130))).toEqual([
        {
          verificationId: 'sam',
          published,
          added: [receipt(sent)],
          error: 'preview_stale',
        },
      ]);
    }
  );
});
