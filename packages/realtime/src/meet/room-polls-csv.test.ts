import { describe, expect, it } from 'vitest';
import { exportPollCsv, type RoomPoll } from './room-polls';

describe('room poll CSV cell typing', () => {
  it('escapes formula text answers but keeps numeric ratings numeric', () => {
    const rating = {
      id: 'poll',
      status: 'active',
      anonymous: false,
      resultsVisible: false,
      type: 'rating',
      min: 1,
      max: 5,
      question: '-1 or +1?',
      responses: [
        {
          userId: 'voter-alice',
          displayName: '-Alice',
          response: { type: 'rating', rating: 4 },
        },
      ],
    } satisfies RoomPoll;
    const csv = exportPollCsv(rating);
    expect(csv).toContain(`"'-1 or +1?"`);
    expect(csv).toContain(`"'-Alice","4"`);
  });
});
