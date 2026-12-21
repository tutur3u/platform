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

describe('SitePageEditor recovery and baseline normalization', () => {
  it('never lets delayed passive Y clear an unresolved create after or during POST rejection', async () => {
    api.createWorkspaceExternalProjectBlock.mockRejectedValueOnce(
      new Error('network response lost')
    );
    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client1 = new QueryClient();
    const view1 = render(buildTree(client1, BASE_PAGE, emptyBody, true));
    const md1 = screen.getByLabelText('Markdown') as HTMLTextAreaElement;

    fireEvent.change(md1, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));

    view1.rerender(
      buildTree(
        client1,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:01:00Z' },
        { blockId: 'block-y', markdown: 'Y', otherBlocks: 0 }
      )
    );
    fireEvent.change(md1, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    view1.unmount();

    // Schedule 2: delayed Y arrives DURING held POST, then POST rejects.
    let rejectPost!: (error: Error) => void;
    api.createWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectPost = reject;
        })
    );
    const client2 = new QueryClient();
    const view2 = render(buildTree(client2, BASE_PAGE, emptyBody, true));
    const md2 = screen.getByLabelText('Markdown') as HTMLTextAreaElement;

    fireEvent.change(md2, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(2)
    );

    view2.rerender(
      buildTree(
        client2,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:01:00Z' },
        { blockId: 'block-y', markdown: 'Y', otherBlocks: 0 }
      )
    );
    rejectPost(new Error('network response lost'));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(3));

    fireEvent.change(md2, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(2));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

    // Authoritative reload reveals X and Y; explicit confirm targets X.
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'block-x',
          entry_id: 'entry-1',
          block_type: 'markdown',
          sort_order: 0,
          content: { markdown: 'A' },
        },
        {
          id: 'block-y',
          entry_id: 'entry-1',
          block_type: 'markdown',
          sort_order: 1,
          content: { markdown: 'Y' },
        },
      ])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    expect(
      await screen.findByText(/2 Markdown blocks exist on this page/)
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Confirm latest target' })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'block-x',
      { content: { markdown: '' } }
    );
  });

  it('recovers a mounted X to Y conflict only after explicit reload and confirmation', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;

    // Deliver Y, then reverse to X: passive reversal remains blocked.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-y', markdown: 'B', otherBlocks: 1 }
      )
    );
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:03:00Z' },
        { blockId: 'block-x', markdown: 'Body', otherBlocks: 0 }
      )
    );
    fireEvent.change(mdInput, { target: { value: 'C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();

    // Explicit reload + confirm adopts block-y while preserving C.
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'block-y',
          entry_id: 'entry-1',
          block_type: 'markdown',
          sort_order: 0,
          content: { markdown: 'B' },
        },
      ])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    const confirmButton = await screen.findByRole('button', {
      name: 'Confirm latest target',
    });
    expect(mdInput.value).toBe('C');
    fireEvent.click(confirmButton);

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'block-y',
      { content: { markdown: 'C' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('clears the create latch on definitive 4xx refusal while keeping 408, 429, 499, 503 and unknown guarded', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
    api.createWorkspaceExternalProjectBlock
      .mockRejectedValueOnce(forbidden)
      .mockResolvedValueOnce({ id: 'block-created' });

    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody, true));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;

    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

    // Access restored + null-ID refresh: corrected create retry succeeds.
    view.rerender(buildTree(client, { ...BASE_PAGE }, { ...emptyBody }, true));
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(2);
    view.unmount();

    // Ambiguous 408, 429, 499, 503 and unknown-status failures stay latched.
    const ambiguousErrors: Error[] = [
      Object.assign(new Error('Timeout'), { status: 408 }),
      Object.assign(new Error('Rate limited'), { status: 429 }),
      Object.assign(new Error('Client closed'), { status: 499 }),
      Object.assign(new Error('Unavailable'), { status: 503 }),
      new Error('unknown transport drop'),
    ];
    let expectedCreates = 2;
    let expectedErrors = 1;
    let expectedRefreshes = 1;
    for (const err of ambiguousErrors) {
      api.createWorkspaceExternalProjectBlock.mockRejectedValueOnce(err);
      const nextClient = new QueryClient();
      const nextView = render(
        buildTree(nextClient, BASE_PAGE, emptyBody, true)
      );
      const nextMd = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
      fireEvent.change(nextMd, { target: { value: 'B' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
      expectedCreates += 1;
      expectedErrors += 1;
      await waitFor(() =>
        expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(
          expectedCreates
        )
      );
      await waitFor(() =>
        expect(toastMocks.error).toHaveBeenCalledTimes(expectedErrors)
      );
      fireEvent.change(nextMd, { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
      expectedRefreshes += 1;
      expectedErrors += 1;
      await waitFor(() =>
        expect(routerMocks.refresh).toHaveBeenCalledTimes(expectedRefreshes)
      );
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1);
      nextView.unmount();
    }
  });

  it('normalizes submitted baseline without clobbering newer edits or reopening guard on refresh', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Save title with trailing spaces: normalizes displayed value and baseline.
    fireEvent.change(titleInput, { target: { value: '  Trimmed Title  ' } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(true));
    expect(titleInput.value).toBe('Trimmed Title');

    view.rerender(
      buildTree(
        client,
        {
          ...BASE_PAGE,
          title: 'Trimmed Title',
          updatedAt: '2026-12-19T00:02:00Z',
        },
        BASE_BODY
      )
    );
    expect(isSaveDisabled()).toBe(true);
    expect(fireEvent.click(backLink)).toBe(true);

    // Held save must not overwrite a newer edit typed before settlement.
    let resolveEntry!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntry = resolve;
        })
    );
    fireEvent.change(titleInput, { target: { value: '  Second  ' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    fireEvent.change(titleInput, { target: { value: '  Second Edited  ' } });
    resolveEntry();
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(2));
    expect(titleInput.value).toBe('  Second Edited  ');
    expect(isSaveDisabled()).toBe(false);
    view.unmount();

    // New page with whitespace-only Markdown normalizes with zero block POSTs.
    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client2 = new QueryClient();
    const view2 = render(buildTree(client2, BASE_PAGE, emptyBody, true));
    const title2 = screen.getByLabelText('Title') as HTMLInputElement;
    const md2 = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const save2 = screen.getByRole('button', {
      name: 'Save',
    }) as HTMLButtonElement;

    fireEvent.change(title2, { target: { value: '  New Page  ' } });
    fireEvent.change(md2, { target: { value: '   \n  ' } });
    fireEvent.click(save2);
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(save2.disabled).toBe(true));
    expect(title2.value).toBe('New Page');
    expect(md2.value).toBe('');
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();

    view2.rerender(
      buildTree(
        client2,
        {
          ...BASE_PAGE,
          title: 'New Page',
          updatedAt: '2026-12-19T00:02:00Z',
        },
        emptyBody,
        true
      )
    );
    expect(save2.disabled).toBe(true);
  });
});
