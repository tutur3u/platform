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
import { useLayoutEffect } from 'react';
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

function makeStudio(
  blocks: SiteSource['blocks'],
  includeEntry = true
): SiteSource {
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
    entries: includeEntry
      ? [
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
        ]
      : [],
    blocks,
    assets: [],
  };
}

function CommitReleaseHarness({
  client,
  page,
  body,
  editsBody,
  onLayoutCommit,
}: {
  client: QueryClient;
  page: SitePage;
  body: SitePageBody;
  editsBody: boolean;
  onLayoutCommit?: () => void;
}) {
  useLayoutEffect(() => {
    onLayoutCommit?.();
  });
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

function buildTree(
  client: QueryClient,
  page: SitePage = BASE_PAGE,
  body: SitePageBody = BASE_BODY,
  editsBody = true
) {
  return (
    <CommitReleaseHarness
      body={body}
      client={client}
      editsBody={editsBody}
      page={page}
    />
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.updateWorkspaceExternalProjectEntry.mockResolvedValue({});
  api.updateWorkspaceExternalProjectBlock.mockResolvedValue({});
  api.publishWorkspaceExternalProjectEntry.mockResolvedValue({});
});

afterEach(cleanup);

describe('SitePageEditor reload invalidation, layout guards and lifecycle transitions', () => {
  it('clears pending confirm target when a second reload rejects or entry is missing', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));

    // Enter conflict and succeed on first reload so Confirm appears.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-y', markdown: 'B', otherBlocks: 1 }
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'block-x',
          entry_id: 'entry-1',
          block_type: 'markdown',
          sort_order: 0,
          content: { markdown: 'Body' },
        },
      ])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    expect(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    ).toBeTruthy();

    // Second reload rejects: Confirm must disappear and zero writes occur.
    api.getWorkspaceExternalProjectStudio.mockRejectedValueOnce(
      new Error('network failure')
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByRole('button', { name: 'Confirm latest target' })
    ).toBeNull();

    // Succeed again, then retry with missing entry: Confirm must disappear.
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'block-x',
          entry_id: 'entry-1',
          block_type: 'markdown',
          sort_order: 0,
          content: { markdown: 'Body' },
        },
      ])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    expect(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    ).toBeTruthy();

    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([], false)
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
    expect(
      screen.queryByRole('button', { name: 'Confirm latest target' })
    ).toBeNull();
    expect(api.updateWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
  });

  it('aborts held entry PATCH released from a parent layout effect during Y or structured commit', async () => {
    // Variant A: X -> Y commit releases held PATCH from parent useLayoutEffect.
    let resolveEntryA!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntryA = resolve;
        })
    );
    const clientA = new QueryClient();
    const viewA = render(buildTree(clientA));
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'C' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    let releasedA = false;
    viewA.rerender(
      <CommitReleaseHarness
        body={{ blockId: 'block-y', markdown: 'Y', otherBlocks: 1 }}
        client={clientA}
        editsBody
        onLayoutCommit={() => {
          if (!releasedA) {
            releasedA = true;
            resolveEntryA();
          }
        }}
        page={{ ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' }}
      />
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
    viewA.unmount();

    // Variant B: X -> structured commit releases held PATCH in layout commit.
    let resolveEntryB!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntryB = resolve;
        })
    );
    const clientB = new QueryClient();
    const viewB = render(buildTree(clientB));
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'C' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );

    let releasedB = false;
    viewB.rerender(
      <CommitReleaseHarness
        body={{ blockId: null, markdown: '', otherBlocks: 1 }}
        client={clientB}
        editsBody={false}
        onLayoutCommit={() => {
          if (!releasedB) {
            releasedB = true;
            resolveEntryB();
          }
        }}
        page={{ ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' }}
      />
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
  });

  it('preserves displaced unsaved Markdown draft across structured confirm, refresh, fields save and recovery', async () => {
    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody, true));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    fireEvent.change(mdInput, { target: { value: 'Unsaved body draft' } });
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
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

    // Fresh structured refresh objects must not re-trip bodyAuthorityLost.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    expect(
      screen.queryByRole('button', { name: 'Reload latest target' })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Discard unsaved body draft' })
    ).toBeTruthy();

    // Save fields with held refresh: zero hidden block writes, draft preserved.
    fireEvent.change(titleInput, { target: { value: 'Fields Title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(1));
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();

    // Unsaved guard stays active while displaced draft is unresolved.
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Recovering back to Markdown restores the preserved unsaved draft.
    view.rerender(
      buildTree(
        client,
        {
          ...BASE_PAGE,
          title: 'Fields Title',
          updatedAt: '2026-12-19T00:03:00Z',
        },
        emptyBody,
        true
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(makeStudio([]));
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );
    const restoredMd = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    expect(restoredMd.value).toBe('Unsaved body draft');

    // Explicit discard path clears displaced draft and unsaved guard.
    view.rerender(
      buildTree(
        client,
        {
          ...BASE_PAGE,
          title: 'Fields Title',
          updatedAt: '2026-12-19T00:04:00Z',
        },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'hero-2',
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
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(2));
    fireEvent.click(
      screen.getByRole('button', { name: 'Discard unsaved body draft' })
    );
    expect(fireEvent.click(backLink)).toBe(true);
  });

  it('surfaces mounted recovery after a failed write on a deleted block X in both refresh orders', async () => {
    // Order 1: null refresh arrives first, then retained X PATCH fails 500.
    api.updateWorkspaceExternalProjectBlock.mockRejectedValueOnce(
      Object.assign(new Error('not found'), { status: 500 })
    );
    api.createWorkspaceExternalProjectBlock.mockResolvedValueOnce({
      id: 'block-new',
    });
    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;

    fireEvent.change(mdInput, { target: { value: 'Draft after delete' } });
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: null, markdown: '', otherBlocks: 0 },
        true
      )
    );
    expect(
      screen.queryByRole('button', { name: 'Reload latest target' })
    ).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole('button', { name: 'Reload latest target' })
    ).toBeTruthy();

    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(makeStudio([]));
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    view.unmount();

    // Order 2: retained X PATCH fails first, then later null refresh arrives.
    api.updateWorkspaceExternalProjectBlock.mockRejectedValueOnce(
      Object.assign(new Error('not found'), { status: 500 })
    );
    api.createWorkspaceExternalProjectBlock.mockResolvedValueOnce({
      id: 'block-new-2',
    });
    const client2 = new QueryClient();
    const view2 = render(buildTree(client2));
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'Draft 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
    expect(
      screen.queryByRole('button', { name: 'Reload latest target' })
    ).toBeNull();

    view2.rerender(
      buildTree(
        client2,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: null, markdown: '', otherBlocks: 0 },
        true
      )
    );
    expect(
      screen.getByRole('button', { name: 'Reload latest target' })
    ).toBeTruthy();

    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(makeStudio([]));
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(2);
  });

  it('recovers editability gain false -> true -> false without remounting and never clears conflicts passively', async () => {
    api.createWorkspaceExternalProjectBlock.mockResolvedValueOnce({
      id: 'block-gained',
    });
    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody, false));
    expect(screen.queryByLabelText('Markdown')).toBeNull();

    // Last structured block removed: editsBody flips false -> true.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        emptyBody,
        true
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(makeStudio([]));
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );

    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    fireEvent.change(mdInput, { target: { value: 'Gained body' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledTimes(1));
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);

    // Subsequent true -> false loss is guarded; passive true never clears it.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:03:00Z' },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:04:00Z' },
        emptyBody,
        true
      )
    );
    expect(screen.queryByLabelText('Markdown')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    view.unmount();

    // Loss immediately after grant (before creating any block) still latches.
    const client2 = new QueryClient();
    const view2 = render(buildTree(client2, BASE_PAGE, emptyBody, false));
    view2.rerender(
      buildTree(
        client2,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        emptyBody,
        true
      )
    );
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(makeStudio([]));
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm latest target' })
    );
    expect(screen.getByLabelText('Markdown')).toBeTruthy();

    view2.rerender(
      buildTree(
        client2,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:03:00Z' },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    expect(screen.queryByLabelText('Markdown')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
  });
});
