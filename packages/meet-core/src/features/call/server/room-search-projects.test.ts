import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const {
  readMeetingSearchProjects,
  readSearchWorkspaceNames,
  SEARCH_PROJECT_LINK_LIMIT,
} = await import('./room-search-projects');

const meeting = { id: 'meeting-1', ws_id: 'ws-1' };
const projectId = (index: number) => `p-${String(index).padStart(5, '0')}`;

/**
 * A fake database holding LINKS project links, answering keyset pages of the
 * private link table and chunked project reads; FAIL names a call to fail.
 */
function fakeDb(
  links: number,
  fail?: {
    linkPage?: number;
    projects?: true;
    missing?: string;
    repeated?: string;
    extra?: string;
  }
) {
  const ids = Array.from({ length: links }, (_, index) => projectId(index));
  const calls = { linkPages: 0, projectReads: 0 };
  const query = (table: string) => {
    const filters: { gt?: string; in?: string[]; limit?: number } = {};
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      gt: (_column: string, value: string) => {
        filters.gt = value;
        return builder;
      },
      limit: (count: number) => {
        filters.limit = count;
        return builder;
      },
      in: (_column: string, values: string[]) => {
        filters.in = values;
        return builder;
      },
      then: (resolve: (value: unknown) => unknown) => {
        if (table === 'task_project_links') {
          calls.linkPages += 1;
          if (fail?.linkPage === calls.linkPages)
            return resolve({ data: null, error: { message: 'down' } });
          const rows = ids
            .filter((id) => !filters.gt || id > filters.gt)
            .slice(0, filters.limit)
            .map((id) => ({ project_id: id }));
          return resolve({ data: rows, error: null });
        }
        if (table === 'workspaces')
          return resolve({
            data: (filters.in ?? [])
              .filter((id) => id !== fail?.missing)
              .concat(fail?.extra ? [fail.extra] : [])
              .map((id) => ({ id, name: `Workspace ${id}` })),
            error: null,
          });
        calls.projectReads += 1;
        if (fail?.projects)
          return resolve({ data: null, error: { message: 'down' } });
        const requested = filters.in ?? [];
        return resolve({
          data: requested
            .filter((id) => id !== fail?.missing)
            .concat(
              fail?.repeated && requested.includes(fail.repeated)
                ? [fail.repeated]
                : [],
              fail?.extra && requested.length ? [fail.extra] : []
            )
            .map((id) => ({
              id,
              name: `Project ${id}`,
              ticket_key: `K${id.slice(-3)}`,
            })),
          error: null,
        });
      },
    };
    return builder;
  };
  const db = { schema: () => ({ from: query }), from: query };
  return { db: db as never, calls };
}

describe('readMeetingSearchProjects', () => {
  it('reads every linked project past the first page', async () => {
    const { db, calls } = fakeDb(450);
    const projects = await readMeetingSearchProjects(db, meeting);
    expect(projects).toHaveLength(450);
    expect(projects?.at(-1)).toEqual({
      name: `Project ${projectId(449)}`,
      ticketKey: 'K449',
    });
    expect(new Set(projects?.map((project) => project.name)).size).toBe(450);
    expect(calls.linkPages).toBe(3);
    expect(calls.projectReads).toBe(5);
  });

  it('reads exactly the limit', async () => {
    const { db } = fakeDb(SEARCH_PROJECT_LINK_LIMIT);
    expect(await readMeetingSearchProjects(db, meeting)).toHaveLength(
      SEARCH_PROJECT_LINK_LIMIT
    );
  });

  it('turns Search off past the limit, never using part of the links', async () => {
    const { db } = fakeDb(SEARCH_PROJECT_LINK_LIMIT + 1);
    expect(await readMeetingSearchProjects(db, meeting)).toBeUndefined();
  });

  it('turns Search off when a later page or a project read fails', async () => {
    expect(
      await readMeetingSearchProjects(fakeDb(450, { linkPage: 2 }).db, meeting)
    ).toBeUndefined();
    expect(
      await readMeetingSearchProjects(fakeDb(3, { projects: true }).db, meeting)
    ).toBeUndefined();
  });

  it('turns Search off when a project read returns fewer rows than it asked for', async () => {
    const { db, calls } = fakeDb(450, { missing: projectId(321) });
    expect(await readMeetingSearchProjects(db, meeting)).toBeUndefined();
    expect(calls.projectReads).toBe(4);
  });

  it('turns Search off when a project read repeats a row or returns one it did not ask for', async () => {
    expect(
      await readMeetingSearchProjects(
        fakeDb(450, { repeated: projectId(12) }).db,
        meeting
      )
    ).toBeUndefined();
    expect(
      await readMeetingSearchProjects(
        fakeDb(3, { extra: 'p-unlinked' }).db,
        meeting
      )
    ).toBeUndefined();
  });

  it('returns no projects for a meeting without links', async () => {
    expect(await readMeetingSearchProjects(fakeDb(0).db, meeting)).toEqual([]);
  });
});

describe('readSearchWorkspaceNames', () => {
  it('reads the meeting and requester workspace names once each', async () => {
    expect(
      await readSearchWorkspaceNames(fakeDb(0).db, ['ws-1', 'ws-2', 'ws-1'])
    ).toEqual(['Workspace ws-1', 'Workspace ws-2']);
  });

  it('turns Search off when a requested workspace is missing from a successful read', async () => {
    expect(
      await readSearchWorkspaceNames(fakeDb(0, { missing: 'ws-2' }).db, [
        'ws-1',
        'ws-2',
      ])
    ).toBeUndefined();
  });

  it('turns Search off when the read returns a workspace it did not ask for', async () => {
    expect(
      await readSearchWorkspaceNames(fakeDb(0, { extra: 'ws-9' }).db, ['ws-1'])
    ).toBeUndefined();
  });
});
