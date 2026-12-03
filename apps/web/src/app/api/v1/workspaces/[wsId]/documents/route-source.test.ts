import { describe, expect, it } from 'vitest';
import { DOCUMENT_ID, mocks, params } from './route-test-fixtures';
import { GET } from './route';
import { GET as detail } from './[documentId]/route';

const MEETING_DOC = '00000000-0000-4000-8000-0000000000a1';
const PLAIN_DOC = '00000000-0000-4000-8000-0000000000a2';
const list = () => GET(new Request('https://example.test'), params);

describe('workspace document source', () => {
  it('marks only documents with a meeting backing, whatever their name', async () => {
    mocks.query.range.mockResolvedValue({
      data: [
        { id: MEETING_DOC, name: 'Design review', owner_id: null },
        { id: PLAIN_DOC, name: 'Untitled meeting', owner_id: null },
      ],
      count: 2,
    });
    mocks.privateQuery.in.mockResolvedValue({
      data: [{ document_id: MEETING_DOC }],
      error: null,
    });

    const body = await (await list()).json();

    expect(mocks.schema).toHaveBeenCalledWith('private');
    expect(mocks.privateFrom).toHaveBeenCalledWith('meeting_documents');
    expect(mocks.privateQuery.select).toHaveBeenCalledWith('document_id');
    expect(mocks.privateQuery.in).toHaveBeenCalledWith('document_id', [
      MEETING_DOC,
      PLAIN_DOC,
    ]);
    expect(
      body.data.map((doc: { id: string; source: unknown }) => [
        doc.id,
        doc.source,
      ])
    ).toEqual([
      [MEETING_DOC, 'meeting'],
      [PLAIN_DOC, null],
    ]);
  });

  it('reads only document_id and passes no backing field through', async () => {
    // The backing row as the table holds it. The mock returns every column
    // whatever the route selects, so any field the route copies leaks here.
    const backing = {
      document_id: MEETING_DOC,
      meeting_id: 'meeting-secret-id',
      tab_id: 'tab-secret-id',
      revision: 424242,
      yjs_state: ['yjs-secret-state'],
      checkpoint_hash: 'checkpoint-secret-hash',
    };
    mocks.query.range.mockResolvedValue({
      data: [{ id: MEETING_DOC, name: 'Standup', owner_id: null }],
      count: 1,
    });
    mocks.query.maybeSingle.mockResolvedValue({
      data: { id: MEETING_DOC, name: 'Standup', owner_id: null },
    });
    mocks.privateQuery.in.mockResolvedValue({ data: [backing], error: null });

    const listed = await (await list()).json();
    const single = await (
      await detail(new Request('https://example.test'), params)
    ).json();

    for (const call of mocks.privateQuery.select.mock.calls)
      expect(call).toEqual(['document_id']);
    expect(mocks.privateQuery.select).toHaveBeenCalledTimes(2);
    expect(listed.data[0].source).toBe('meeting');
    expect(single.data.source).toBe('meeting');
    const text = JSON.stringify({ listed, single });
    for (const [field, value] of Object.entries(backing)) {
      if (field === 'document_id') continue;
      expect(text).not.toContain(field);
      expect(text).not.toContain(JSON.stringify(value).replace(/^\[|\]$/g, ''));
    }
  });

  it('skips the lookup for an empty page', async () => {
    const body = await (await list()).json();
    expect(body.data).toEqual([]);
    expect(mocks.schema).not.toHaveBeenCalled();
  });

  it('fails the list instead of mislabelling rows on a lookup error', async () => {
    mocks.query.range.mockResolvedValue({
      data: [{ id: MEETING_DOC, name: 'Standup', owner_id: null }],
      count: 1,
    });
    mocks.privateQuery.in.mockResolvedValue({
      data: null,
      error: { message: 'unavailable' },
    });
    expect((await list()).status).toBe(500);
  });

  it('returns the source for a single document', async () => {
    mocks.query.maybeSingle.mockResolvedValue({
      data: { id: DOCUMENT_ID, name: 'Standup', owner_id: null },
    });
    mocks.privateQuery.in.mockResolvedValue({
      data: [{ document_id: DOCUMENT_ID }],
      error: null,
    });

    const body = await (
      await detail(new Request('https://example.test'), params)
    ).json();

    expect(mocks.privateQuery.in).toHaveBeenCalledWith('document_id', [
      DOCUMENT_ID,
    ]);
    expect(body.data.source).toBe('meeting');
  });

  it.each(['member', 'user'] as const)(
    'never reads meeting backings without %s',
    async (gate) => {
      mocks[gate] = false;
      await list();
      await detail(new Request('https://example.test'), params);
      expect(mocks.schema).not.toHaveBeenCalled();
    }
  );
});
