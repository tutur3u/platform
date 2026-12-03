import { describe, expect, it } from 'vitest';
import { endedActivities } from './ended-activities';

describe('endedActivities', () => {
  it('lists the document, each board once and openable recordings in order', () => {
    const items = endedActivities({
      documentId: 'doc-1',
      boards: [
        { boardId: 'b1', title: 'Plan' },
        { boardId: 'b1', title: 'Plan' },
        { boardId: 'b2', title: 'Retro' },
      ],
      recordings: [
        {
          sessionId: 'late',
          startedAt: '2026-12-03T10:00:00Z',
          endedAt: '2026-12-03T10:30:00Z',
          status: 'ready',
        },
        {
          sessionId: 'broken',
          startedAt: '2026-12-03T09:30:00Z',
          status: 'failed',
        },
        {
          sessionId: 'early',
          startedAt: '2026-12-03T09:00:00Z',
          status: 'uploading',
        },
      ],
    });
    expect(items.map((item) => item.key)).toEqual([
      'document:doc-1',
      'whiteboard:b1',
      'whiteboard:b2',
      'recording:early',
      'recording:late',
    ]);
    expect(items.at(-1)).toMatchObject({ status: 'ready', minutes: 30 });
    expect(items.at(-2)).toMatchObject({ status: 'processing', minutes: null });
  });

  it('is empty when every source is unreadable or empty', () => {
    expect(
      endedActivities({ documentId: null, boards: [], recordings: [] })
    ).toEqual([]);
  });
});
