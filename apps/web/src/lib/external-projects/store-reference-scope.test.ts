import { expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  deleteWorkspaceStorageObjectByPath: vi.fn(),
}));
vi.mock('./cache', () => ({
  invalidateWorkspaceExternalProjectCache: vi.fn(),
}));

import {
  createWorkspaceExternalProjectAsset,
  createWorkspaceExternalProjectBlock,
  createWorkspaceExternalProjectEntry,
  createWorkspaceExternalProjectFieldDefinition,
  updateWorkspaceExternalProjectAsset,
  updateWorkspaceExternalProjectFieldDefinition,
} from './store';

function fixture(owned: boolean) {
  const write = vi.fn();
  const from = vi.fn((table: string) => {
    const filters: Record<string, string> = {};
    const query = {
      select: () => query,
      eq: (key: string, value: string) => {
        filters[key] = value;
        return query;
      },
      maybeSingle: async () => ({
        data:
          owned && filters.ws_id === 'workspace-a' && filters.id === 'reference'
            ? { id: 'reference' }
            : null,
        error: null,
      }),
      insert: () => {
        write(table);
        return query;
      },
      update: () => {
        write(table);
        return query;
      },
      single: async () => ({ data: { id: 'saved' }, error: null }),
    };
    return query;
  });
  return { write, db: { from } };
}
const field = {
  workspaceId: 'workspace-a',
  actorId: 'actor',
  key: 'field',
  field_scope: 'metadata',
  field_type: 'string',
  collection_id: 'reference',
} as const;
const block = {
  workspaceId: 'workspace-a',
  actorId: 'actor',
  block_type: 'text',
  content: {},
  entry_id: 'reference',
};
const entry = {
  workspaceId: 'workspace-a',
  actorId: 'actor',
  collection_id: 'reference',
  metadata: {},
  profile_data: {},
  slug: 'page',
  status: 'draft',
  title: 'Page',
} as const;
const asset = (ref: 'block_id' | 'entry_id') => ({
  workspaceId: 'workspace-a',
  actorId: 'actor',
  asset_type: 'image',
  metadata: {},
  [ref]: 'reference',
});
const actions = {
  block: (db: never) => createWorkspaceExternalProjectBlock(block, db),
  'field-create': (db: never) =>
    createWorkspaceExternalProjectFieldDefinition(field, db),
  'field-update': (db: never) =>
    updateWorkspaceExternalProjectFieldDefinition('field', field, db),
  'entry-create': (db: never) => createWorkspaceExternalProjectEntry(entry, db),
  'asset-create by entry': (db: never) =>
    createWorkspaceExternalProjectAsset(asset('entry_id'), db),
  'asset-create by block': (db: never) =>
    createWorkspaceExternalProjectAsset(asset('block_id'), db),
  'asset-update by block': (db: never) =>
    updateWorkspaceExternalProjectAsset('asset', asset('block_id'), db),
};
for (const [action, act] of Object.entries(actions)) {
  const run = (db: ReturnType<typeof fixture>['db']) => act(db as never);
  it(`rejects a foreign reference before ${action}`, async () => {
    const { db, write } = fixture(false);
    await expect(run(db)).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
  });
  it(`preserves owned references for ${action}`, async () => {
    const { db, write } = fixture(true);
    await expect(run(db)).resolves.toEqual({ id: 'saved' });
    expect(write).toHaveBeenCalledOnce();
  });
}
