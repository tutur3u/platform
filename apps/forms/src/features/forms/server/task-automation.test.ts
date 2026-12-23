// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultFormStudioInput } from '../schema';

const mocks = vi.hoisted(() => ({
  existing: vi.fn(),
  list: vi.fn(),
  from: vi.fn(),
  upsert: vi.fn(),
}));

vi.mock('@tuturuuu/email-service', () => ({ sendWorkspaceEmail: vi.fn() }));
vi.mock('./client', () => ({
  getPrivateFormsClient: () => ({
    from: () => {
      const query = Object.assign(Promise.resolve({ error: null }), {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        range: () => query,
        maybeSingle: mocks.existing,
        upsert: mocks.upsert,
        delete: () => query,
        insert: async () => ({ error: null }),
      });
      return query;
    },
  }),
}));

import { saveFormDefinition } from './mutations';
import { listWorkspaceTaskLists } from './submission-actions';

const LIST_ID = '50000000-0000-0000-0000-000000000099';
const OTHER_LIST_ID = '50000000-0000-0000-0000-000000000098';
const on = { enabled: true, listId: LIST_ID, titlePrefix: '[Lead]' };
const off = { ...on, enabled: false };
const unset = { enabled: false, listId: null, titlePrefix: '' };

const supabase = { from: mocks.from } as never;

function save(
  next: typeof on | typeof unset,
  {
    stored,
    canManageProjects,
  }: { stored?: typeof on | typeof unset; canManageProjects: boolean }
) {
  const input = createDefaultFormStudioInput();
  input.settings.autoCreateTask = next;
  mocks.existing.mockResolvedValue({
    data: stored
      ? {
          ws_id: 'workspace',
          creator_id: 'creator',
          settings: { ...input.settings, autoCreateTask: stored },
        }
      : null,
    error: null,
  });
  return saveFormDefinition({
    supabase,
    wsId: 'workspace',
    creatorId: 'actor',
    canManageProjects,
    formId: stored ? 'form' : undefined,
    input,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.upsert.mockResolvedValue({ error: null });
  mocks.list.mockResolvedValue({ data: null, error: null });
  mocks.from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      order: () => query,
      range: () => query,
      is: () => query,
      maybeSingle: mocks.list,
    };
    return query;
  });
});

describe('without manage_projects', () => {
  it.each([
    ['turning automation on', on, off],
    ['turning automation off', off, on],
    ['choosing another list', { ...on, listId: OTHER_LIST_ID }, on],
    ['changing the title prefix', { ...on, titlePrefix: 'x' }, on],
    ['creating a form with automation', on, undefined],
  ])('refuses %s with 403 before any write', async (_name, next, stored) => {
    await expect(
      save(next, { stored, canManageProjects: false })
    ).rejects.toMatchObject({ status: 403 });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('saves the rest of a form whose automation is unchanged', async () => {
    await expect(
      save(on, { stored: on, canManageProjects: false })
    ).resolves.toBe('form');
    await expect(
      save(unset, { canManageProjects: false })
    ).resolves.toBeTruthy();
  });

  it('reads no board or list', async () => {
    await expect(
      listWorkspaceTaskLists(supabase, 'workspace', {
        canManageProjects: false,
      })
    ).resolves.toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

describe('with manage_projects', () => {
  it('saves with automation off after its list was deleted or archived', async () => {
    await expect(
      save(off, { stored: on, canManageProjects: true })
    ).resolves.toBe('form');
    expect(mocks.upsert).toHaveBeenCalledOnce();
  });

  it('refuses an unavailable or foreign list with 400 while on', async () => {
    await expect(
      save(on, { stored: off, canManageProjects: true })
    ).rejects.toMatchObject({ status: 400 });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('accepts a list the workspace owns', async () => {
    mocks.list.mockResolvedValue({ data: { id: LIST_ID }, error: null });
    await expect(
      save(on, { stored: off, canManageProjects: true })
    ).resolves.toBe('form');
  });
});
