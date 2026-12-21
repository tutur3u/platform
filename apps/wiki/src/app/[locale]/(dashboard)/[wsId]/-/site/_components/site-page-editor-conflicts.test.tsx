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
import type { SitePage, SitePageBody } from '@/lib/site/site-model';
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

vi.mock('@tuturuuu/internal-api/external-projects', () => api);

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
  blockId: 'md',
  markdown: 'Body',
  otherBlocks: 0,
};

function buildTree(
  client: QueryClient,
  page: SitePage = BASE_PAGE,
  body: SitePageBody = BASE_BODY
) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SitePageEditor
          body={body}
          collectionType="characters"
          editsBody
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

describe('SitePageEditor split-save conflicts and unresolved creates', () => {
  it('flags a concurrent restoration matching the old baseline during a split save and blocks clean publish', async () => {
    let resolveBlock!: () => void;
    api.updateWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBlock = resolve;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Edit title Original -> A and click Save and publish; hold block update.
    fireEvent.change(titleInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );

    // Another tab restores Original while the block write is still in flight.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, title: 'Original', updatedAt: '2026-12-19T00:02:00Z' },
        { ...BASE_BODY }
      )
    );

    // Resolving the block write must abort publish and keep A dirty/guarded.
    resolveBlock();
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(titleInput.value).toBe('A');
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Retrying Save and publish writes title A strictly before publishing.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'entry-1',
      { title: 'A', slug: 'kyrian', summary: null }
    );
    const entryOrder =
      api.updateWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(entryOrder).toBeLessThan(publishOrder);
  });

  it('aborts the current Save and publish immediately when an external B conflict arrives during save', async () => {
    let resolveBlock!: () => void;
    api.updateWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBlock = resolve;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    fireEvent.change(titleInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );

    // External title B arrives while block write is still pending.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, title: 'B', updatedAt: '2026-12-19T00:02:00Z' },
        { ...BASE_BODY }
      )
    );

    // Once block write resolves, zero publish calls may occur.
    resolveBlock();
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(titleInput.value).toBe('A');
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Reconciled retry writes A strictly before calling publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'entry-1',
      { title: 'A', slug: 'kyrian', summary: null }
    );
    const entryOrder =
      api.updateWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(entryOrder).toBeLessThan(publishOrder);
  });

  it('remembers initial entry snapshot across 1 -> 2 -> 1 before any local save', async () => {
    api.publishWorkspaceExternalProjectEntry.mockRejectedValueOnce(
      new Error('publish failed')
    );

    const client = new QueryClient();
    const initialPage: SitePage = {
      ...BASE_PAGE,
      updatedAt: '2026-12-19T00:02:00Z',
    };
    const initialBody: SitePageBody = { ...BASE_BODY, markdown: 'B' };
    const view = render(buildTree(client, initialPage, initialBody));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Clean Publish fails with no local save.
    const publishButton = () =>
      screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
    fireEvent.click(publishButton());
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    await waitFor(() => expect(publishButton().disabled).toBe(false));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();

    // Switch to entry-2, then return to entry-1 with stale Body @ 00:01.
    const secondPage: SitePage = {
      ...BASE_PAGE,
      id: 'entry-2',
      title: 'Second',
      slug: 'second',
    };
    const secondBody: SitePageBody = {
      blockId: 'md-2',
      markdown: 'Second body',
      otherBlocks: 0,
    };
    view.rerender(buildTree(client, secondPage, secondBody));
    expect(isSaveDisabled()).toBe(true);

    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:01:00Z' },
        { ...BASE_BODY, markdown: 'Body' }
      )
    );
    expect(mdInput.value).toBe('Body');
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Publishing writes visible Body strictly before the 2nd publish.
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'md',
      { content: { markdown: 'Body' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[1]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('keeps a first pending save conflicted when returning to external B before settlement', async () => {
    let resolveBlockA!: () => void;
    api.updateWorkspaceExternalProjectBlock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveBlockA = resolve;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Start first save of A and hold its block write.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );

    // Switch to entry-2, then return to entry-1 carrying external B before settlement.
    const secondPage: SitePage = {
      ...BASE_PAGE,
      id: 'entry-2',
      title: 'Second',
      slug: 'second',
    };
    const secondBody: SitePageBody = {
      blockId: 'md-2',
      markdown: 'Second body',
      otherBlocks: 0,
    };
    view.rerender(buildTree(client, secondPage, secondBody));
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { ...BASE_BODY, markdown: 'B' }
      )
    );

    // Resolve Save A, then edit back to A: conflict must remain latched.
    resolveBlockA();
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    fireEvent.change(mdInput, { target: { value: 'A' } });
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenNthCalledWith(
      2,
      'ws-1',
      'md',
      { content: { markdown: 'A' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });

  it('blocks empty retry publish after a lost block-create response until refresh recovers the block ID', async () => {
    api.createWorkspaceExternalProjectBlock.mockRejectedValueOnce(
      new Error('network response lost')
    );

    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Enter A and attempt Save and publish: create commits X on server, response lost.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1)
    );
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

    // Clear Markdown and retry before refresh: must block publish and trigger refresh.
    fireEvent.change(mdInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Passive prop delivery alone cannot clear an unresolved create latch.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-x', markdown: 'A', otherBlocks: 0 }
      )
    );
    expect(mdInput.value).toBe('');
    expect(isSaveDisabled()).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(2));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

    // Explicit authoritative reload and confirmation recovers single block-x.
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce({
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
      blocks: [
        {
          id: 'block-x',
          entry_id: 'entry-1',
          block_type: 'markdown',
          sort_order: 0,
          content: { markdown: 'A' },
        },
      ],
      assets: [],
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    const confirmButton = await screen.findByRole('button', {
      name: 'Confirm latest target',
    });
    expect(mdInput.value).toBe('');
    fireEvent.click(confirmButton);

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      'block-x',
      { content: { markdown: '' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });
});
