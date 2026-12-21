import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  createWorkspaceExternalProjectAsset: vi.fn(),
  createWorkspaceExternalProjectBlock: vi.fn(),
  createWorkspaceExternalProjectEntry: vi.fn(),
  deleteWorkspaceExternalProjectEntry: vi.fn(),
  getWorkspaceExternalProjectStudio: vi.fn(),
  publishWorkspaceExternalProjectEntry: vi.fn(),
  updateWorkspaceExternalProjectBlock: vi.fn(),
  updateWorkspaceExternalProjectEntry: vi.fn(),
  updateWorkspaceExternalProjectEntryBundle: vi.fn(),
  uploadWorkspaceExternalProjectAssetFile: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/external-projects', () => api);

import {
  addSitePageImage,
  createSitePage,
  moveSitePages,
  saveSitePage,
} from './site-actions';

const fields = { title: 'Kyrian', slug: 'kyrian', summary: '' };

beforeEach(() => {
  vi.resetAllMocks();
  api.createWorkspaceExternalProjectEntry.mockResolvedValue({ id: 'new' });
  api.uploadWorkspaceExternalProjectAssetFile.mockResolvedValue({
    path: 'ws/characters/kyrian/a.png',
  });
  api.createWorkspaceExternalProjectAsset.mockResolvedValue({ id: 'asset' });
});

describe('saveSitePage', () => {
  it('updates only the page fields and its own Markdown block', async () => {
    await saveSitePage(
      'ws',
      'entry',
      fields,
      {
        blockId: 'md',
        markdown: '# New',
        otherBlocks: 7,
      },
      { editsBody: true }
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledWith(
      'ws',
      'entry',
      { title: 'Kyrian', slug: 'kyrian', summary: null }
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws',
      'md',
      { content: { markdown: '# New' } }
    );
    // The bundle route replaces every block and relation; never use it here.
    expect(
      api.updateWorkspaceExternalProjectEntryBundle
    ).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
  });

  it('skips all block writes unless editsBody is explicitly true', async () => {
    const omitted = await saveSitePage('ws', 'entry', fields, {
      blockId: 'md',
      markdown: '# Hidden',
      otherBlocks: 1,
    });
    expect(omitted).toEqual({ blockId: null });
    const disabled = await saveSitePage(
      'ws',
      'entry',
      fields,
      { blockId: null, markdown: '# Hidden', otherBlocks: 1 },
      { editsBody: false }
    );
    expect(disabled).toEqual({ blockId: null });
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
  });

  it('adds a Markdown block only when a page without one gets a body', async () => {
    const emptyResult = await saveSitePage(
      'ws',
      'entry',
      fields,
      {
        blockId: null,
        markdown: '   ',
        otherBlocks: 3,
      },
      { editsBody: true }
    );
    expect(emptyResult).toEqual({ blockId: null });
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();

    api.createWorkspaceExternalProjectBlock.mockResolvedValueOnce({
      id: 'created-md',
    });
    const createdResult = await saveSitePage(
      'ws',
      'entry',
      fields,
      {
        blockId: null,
        markdown: 'Body',
        otherBlocks: 3,
      },
      { editsBody: true }
    );
    expect(createdResult).toEqual({ blockId: 'created-md' });
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledWith('ws', {
      block_type: 'markdown',
      content: { markdown: 'Body' },
      entry_id: 'entry',
      sort_order: 0,
    });
  });

  it('does not write the body when the field update is refused', async () => {
    api.updateWorkspaceExternalProjectEntry.mockRejectedValue(new Error('403'));
    await expect(
      saveSitePage(
        'ws',
        'entry',
        fields,
        {
          blockId: 'md',
          markdown: 'x',
          otherBlocks: 0,
        },
        { editsBody: true }
      )
    ).rejects.toThrow('403');
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
  });
});

describe('createSitePage', () => {
  it('creates a draft and places it at the end of its section', async () => {
    await createSitePage('ws', 'section', { title: 'T', slug: 't' }, 4);
    expect(api.createWorkspaceExternalProjectEntry).toHaveBeenCalledWith('ws', {
      collection_id: 'section',
      metadata: {},
      profile_data: {},
      slug: 't',
      status: 'draft',
      title: 'T',
    });
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledWith(
      'ws',
      'new',
      { sort_order: 4 }
    );
  });

  it('skips the position write for the first page', async () => {
    await createSitePage('ws', 'section', { title: 'T', slug: 't' }, 0);
    expect(api.updateWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
  });
});

describe('moveSitePages', () => {
  it('writes positions in order and stops at the first refusal', async () => {
    api.updateWorkspaceExternalProjectEntry
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('409'));
    await expect(
      moveSitePages('ws', [
        { id: 'a', sortOrder: 0 },
        { id: 'b', sortOrder: 1 },
        { id: 'c', sortOrder: 2 },
      ])
    ).rejects.toThrow('409');
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2);
  });
});

describe('addSitePageImage', () => {
  it('stores the image on the page and adds it to the published gallery', async () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    await addSitePageImage(
      'ws',
      { id: 'entry', slug: 'kyrian' },
      'characters',
      file,
      '  '
    );
    expect(api.uploadWorkspaceExternalProjectAssetFile).toHaveBeenCalledWith(
      'ws',
      file,
      { collectionType: 'characters', entrySlug: 'kyrian' }
    );
    expect(api.createWorkspaceExternalProjectAsset).toHaveBeenCalledWith(
      'ws',
      expect.objectContaining({
        alt_text: 'a.png',
        asset_type: 'image',
        entry_id: 'entry',
        storage_path: 'ws/characters/kyrian/a.png',
      })
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledWith(
      'ws',
      'entry',
      { studio_media: { gallery: ['asset'] } }
    );
  });
});
