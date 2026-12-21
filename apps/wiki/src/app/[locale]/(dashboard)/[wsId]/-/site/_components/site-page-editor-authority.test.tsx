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

describe('SitePageEditor body authority and mid-write guards', () => {
  it('blocks writes when Markdown X converts to structured and allows fields-only save after confirm', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Second editor converts block-x in place to a structured block.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    expect(screen.queryByLabelText('Markdown')).toBeNull();

    // Changing only title and clicking Save and publish emits zero writes.
    fireEvent.change(titleInput, { target: { value: 'Updated Title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Authoritative reload + confirm enables fields-only save with zero blocks.
    api.getWorkspaceExternalProjectStudio.mockResolvedValueOnce(
      makeStudio([
        {
          id: 'block-x',
          entry_id: 'entry-1',
          block_type: 'hero',
          sort_order: 0,
          content: { heading: 'Structured' },
        },
      ])
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload latest target' })
    );
    const confirmButton = await screen.findByRole('button', {
      name: 'Confirm latest target',
    });
    expect(titleInput.value).toBe('Updated Title');
    fireEvent.click(confirmButton);

    // Repeated fresh-object structured deliveries remain stable without re-locking.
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

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledWith(
      'ws-1',
      'entry-1',
      { title: 'Updated Title', slug: 'kyrian', summary: null }
    );
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
  });

  it('blocks creating a hidden Markdown block when an empty page with draft becomes structured-only', async () => {
    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody, true));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;

    fireEvent.change(mdInput, { target: { value: 'Hidden draft' } });
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: null, markdown: '', otherBlocks: 1 },
        false
      )
    );
    expect(screen.queryByLabelText('Markdown')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
  });

  it('aborts block PATCH and publish when primary block changes X to Y during a held entry PATCH', async () => {
    let resolveEntry!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntry = resolve;
        })
    );

    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;

    fireEvent.change(mdInput, { target: { value: 'C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    // Deliver block-y as primary while entry PATCH is still held.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-y', markdown: 'Other', otherBlocks: 1 }
      )
    );

    resolveEntry();
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
    expect(isSaveDisabled()).toBe(false);
  });

  it('aborts block POST and emits no success toast when Y arrives during a held entry PATCH from null', async () => {
    let resolveEntry!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntry = resolve;
        })
    );

    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody, true));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;

    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );

    // Another writer creates block-y while the entry PATCH is held.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-y', markdown: 'Y body', otherBlocks: 0 }
      )
    );

    resolveEntry();
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
    expect(isSaveDisabled()).toBe(false);
  });
});
