// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SitePage, SitePageBody, SiteSource } from '@/lib/site/site-model';
import messages from '../../../../../../../../messages/en.json';
import { SitePageEditor } from './site-page-editor';

const api = vi.hoisted(() => ({
  createWorkspaceExternalProjectAsset: vi.fn(),
  createWorkspaceExternalProjectBlock: vi.fn(),
  createWorkspaceExternalProjectEntry: vi.fn(),
  deleteWorkspaceExternalProjectEntry: vi.fn(),
  getWorkspaceExternalProjectStudio: vi.fn(),
  publishWorkspaceExternalProjectEntry: vi.fn(),
  updateWorkspaceExternalProjectBlock: vi.fn(),
  updateWorkspaceExternalProjectEntry: vi.fn(),
  uploadWorkspaceExternalProjectAssetFile: vi.fn(),
}));

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/external-projects', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: toastMocks }));

vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
  useRouter: () => routerMocks,
}));

vi.mock('@tuturuuu/ui/wiki/wiki-markdown-editor', () => ({
  WikiMarkdownEditor: (props: {
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Markdown"
      onChange={(event) => props.onChange(event.target.value)}
      value={props.value}
    />
  ),
}));

const BASE_PAGE: SitePage = {
  id: 'entry-1',
  sectionId: 'characters',
  title: 'Original',
  slug: 'kyrian',
  summary: '',
  status: 'draft',
  sortOrder: 0,
  updatedAt: '2026-12-19T00:00:00Z',
};

const BASE_BODY: SitePageBody = {
  blockId: 'block-x',
  markdown: 'Body',
  otherBlocks: 0,
};

function makeStudio(blocks: SiteSource['blocks']): SiteSource {
  return {
    binding: { canonical_project: { display_name: 'Site', metadata: {} } },
    collections: [
      {
        id: 'characters',
        slug: 'characters',
        title: 'Characters',
        collection_type: 'characters',
        is_enabled: true,
      },
    ],
    entries: [
      {
        id: 'entry-1',
        collection_id: 'characters',
        slug: 'kyrian',
        title: 'Original',
        summary: null,
        status: 'draft',
        sort_order: 0,
        updated_at: '2026-12-19T00:02:00Z',
      },
    ],
    blocks,
    assets: [],
  };
}

function buildTree(
  client: QueryClient,
  page: SitePage = BASE_PAGE,
  body: SitePageBody = BASE_BODY,
  editsBody = true
) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SitePageEditor
          body={body}
          collectionType="characters"
          editsBody={editsBody}
          images={[]}
          page={page}
          section={{ id: 'characters', title: 'Characters' }}
          siteEditorHref={null}
          ws="fysh"
          wsId="ws-1"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.updateWorkspaceExternalProjectEntry.mockResolvedValue({});
  api.updateWorkspaceExternalProjectBlock.mockResolvedValue({});
  api.publishWorkspaceExternalProjectEntry.mockResolvedValue({});
});

afterEach(cleanup);

describe('SitePageEditor populated hydration and existing-block whitespace displacement', () => {
  it('hydrates server Markdown on confirmed return from fields-only mode without draft and after discard', async () => {
    const serverBlock = {
      id: 'block-x',
      entry_id: 'entry-1',
      block_type: 'markdown',
      sort_order: 0,
      content: { markdown: 'Server text' },
    };

    // Case 1: Start fields-only with no Markdown draft, then restore X.
    const client1 = new QueryClient();
    const view1 = render(
      buildTree(
        client1,
        BASE_PAGE,
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    view1.rerender(
      buildTree(
        client1,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-x', markdown: 'Server text', otherBlocks: 0 },
        true
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([serverBlock])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );

    const md1 = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    expect(md1.value).toBe('Server text');

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Title Only 1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'block-x',
      { content: { markdown: 'Server text' } }
    );
    view1.unmount();

    // Case 2: Confirm structured mode, explicitly discard displaced draft, then restore X.
    const client2 = new QueryClient();
    const view2 = render(buildTree(client2));
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'Old local draft' },
    });
    view2.rerender(
      buildTree(
        client2,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:01:00Z' },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'hero-1',
          entry_id: 'entry-1',
          block_type: 'hero',
          sort_order: 0,
          content: { heading: 'Hero' },
        },
      ])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Discard unsaved body draft' })
    );

    view2.rerender(
      buildTree(
        client2,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-x', markdown: 'Server text', otherBlocks: 0 },
        true
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([serverBlock])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );

    const md2 = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    expect(md2.value).toBe('Server text');

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Title Only 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'block-x',
      { content: { markdown: 'Server text' } }
    );
  });

  it('preserves whitespace and empty edits on an existing block across structured conversion', async () => {
    const heroStudio = makeStudio([
      {
        id: 'hero-1',
        entry_id: 'entry-1',
        block_type: 'hero',
        sort_order: 0,
        content: { heading: 'Hero' },
      },
    ]);
    const restoredStudio = makeStudio([
      {
        id: 'block-x',
        entry_id: 'entry-1',
        block_type: 'markdown',
        sort_order: 0,
        content: { markdown: 'Body' },
      },
    ]);

    for (const editedBody of ['   \n', '']) {
      vi.clearAllMocks();
      api.updateWorkspaceExternalProjectEntry.mockResolvedValue({});
      api.updateWorkspaceExternalProjectBlock.mockResolvedValue({});
      api.publishWorkspaceExternalProjectEntry.mockResolvedValue({});

      const client = new QueryClient();
      const view = render(buildTree(client));
      const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
      const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
      const backLink = screen.getByRole('link', { name: /Characters/i });

      fireEvent.change(mdInput, { target: { value: editedBody } });
      view.rerender(
        buildTree(
          client,
          { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
          { blockId: null, markdown: '', otherBlocks: 1 },
          false
        )
      );
      api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(heroStudio);
      fireEvent.click(
        screen.getByRole('button', { name: 'Reload latest target' })
      );
      fireEvent.click(
        await screen.findByRole('button', { name: 'Confirm latest target' })
      );

      // Displaced draft survives fields save and keeps unsaved guard active.
      expect(
        screen.getByRole('button', { name: 'Discard unsaved body draft' })
      ).toBeTruthy();
      fireEvent.change(titleInput, { target: { value: 'Saved Title' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(1));
      expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
      expect(fireEvent.click(backLink)).toBe(false);
      expect(await screen.findByRole('alertdialog')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

      // Recovering back to Markdown restores the exact whitespace or empty edit.
      view.rerender(
        buildTree(
          client,
          {
            ...BASE_PAGE,
            title: 'Saved Title',
            updatedAt: '2026-12-19T00:03:00Z',
          },
          BASE_BODY,
          true
        )
      );
      api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
        restoredStudio
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'Reload latest target' })
      );
      fireEvent.click(
        await screen.findByRole('button', { name: 'Confirm latest target' })
      );
      const restored = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
      expect(restored.value).toBe(editedBody);

      // Convert again and verify explicit discard clears the guard cleanly.
      view.rerender(
        buildTree(
          client,
          {
            ...BASE_PAGE,
            title: 'Saved Title',
            updatedAt: '2026-12-19T00:04:00Z',
          },
          { blockId: null, markdown: '', otherBlocks: 1 },
          false
        )
      );
      api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(heroStudio);
      fireEvent.click(
        screen.getByRole('button', { name: 'Reload latest target' })
      );
      fireEvent.click(
        await screen.findByRole('button', { name: 'Confirm latest target' })
      );
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(2));
      fireEvent.click(
        screen.getByRole('button', { name: 'Discard unsaved body draft' })
      );
      expect(fireEvent.click(backLink)).toBe(true);
      view.unmount();
    }
  });
});
