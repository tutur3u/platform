import { expect, it, vi } from 'vitest';
import { migrateWorkspaceStorageBetweenProviders } from './workspace-storage-migration';

const mocks = vi.hoisted(() => ({
  download: vi.fn(async () => ({ buffer: new Uint8Array(1) })),
  upload: vi.fn(async () => undefined),
}));
vi.mock('server-only', () => ({}));
vi.mock('./workspace-storage-auto-extract', () => ({}));
vi.mock('./workspace-storage-provider', () => ({
  WorkspaceStorageError: class extends Error {},
  resolveWorkspaceStorageBackendConfig: async () => ({ provider: 'r2' }),
  listWorkspaceStorageRawObjectsForProvider: async () =>
    [
      'documents/plan.pdf',
      '.tuturuuu/vision/made-up.webp',
      '.tuturuuu/other/file.bin',
    ].map((path) => ({ path, isFolderPlaceholder: false })),
  downloadWorkspaceStorageObjectForProvider: mocks.download,
  uploadWorkspaceStorageFileDirectToProvider: mocks.upload,
}));

it('leaves the photos of vision boards where their rows say', async () => {
  const done = await migrateWorkspaceStorageBetweenProviders('made-up', {
    sourceProvider: 'supabase',
    targetProvider: 'r2',
  });
  expect(done).toMatchObject({ filesCopied: 2, skipped: 1 });
  for (const { mock } of [mocks.download, mocks.upload])
    expect(mock.calls.map((call) => (call as unknown[])[2])).toEqual([
      'documents/plan.pdf',
      '.tuturuuu/other/file.bin',
    ]);
});
