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
  blockId: 'block-x',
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

describe('SitePageEditor block identity and retry guards', () => {
  it('blocks writes and publish when a new primary block Y replaces X with differing text', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Another editor moves block-y ahead of writable block-x with text B.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' },
        { blockId: 'block-y', markdown: 'B', otherBlocks: 1 }
      )
    );
    expect(mdInput.value).toBe('Body');
    expect(isSaveDisabled()).toBe(false);

    // Edit to C and attempt Save and publish: must fail closed with zero writes.
    fireEvent.change(mdInput, { target: { value: 'C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.updateWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  });

  it('flags block identity changes on equal text, reversed Y -> X deliveries, and entry return', async () => {
    const client = new QueryClient();
    const view = render(buildTree(client));
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;
    const backLink = screen.getByRole('link', { name: /Characters/i });

    // Block Y arrives with identical text and timestamp.
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE },
        { blockId: 'block-y', markdown: 'Body', otherBlocks: 1 }
      )
    );
    expect(isSaveDisabled()).toBe(false);

    // Reversed delivery carrying old block-x must NOT clear the identity conflict.
    view.rerender(buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY }));
    expect(isSaveDisabled()).toBe(false);
    expect(fireEvent.click(backLink)).toBe(false);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.updateWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

    // Switch to a fresh entry-2, back to entry-1, then return to entry-2 with block-2b.
    const secondPage: SitePage = {
      ...BASE_PAGE,
      id: 'entry-2',
      title: 'Second',
      slug: 'second',
    };
    const secondBody: SitePageBody = {
      blockId: 'block-2',
      markdown: 'Second body',
      otherBlocks: 0,
    };
    view.rerender(buildTree(client, secondPage, secondBody));
    expect(isSaveDisabled()).toBe(true);
    view.rerender(
      buildTree(
        client,
        { ...BASE_PAGE },
        { blockId: 'block-y', markdown: 'Body', otherBlocks: 1 }
      )
    );
    expect(isSaveDisabled()).toBe(false);
    view.rerender(
      buildTree(
        client,
        { ...secondPage },
        { blockId: 'block-2b', markdown: 'Second body', otherBlocks: 1 }
      )
    );
    expect(isSaveDisabled()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(routerMocks.refresh).toHaveBeenCalledTimes(2));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
  });

  it('allows corrected retry with one block creation after an initial entry update rejection', async () => {
    api.updateWorkspaceExternalProjectEntry.mockRejectedValueOnce(
      new Error('duplicate slug')
    );
    api.createWorkspaceExternalProjectBlock.mockResolvedValueOnce({
      id: 'block-created-1',
    });

    const emptyBody: SitePageBody = {
      blockId: null,
      markdown: '',
      otherBlocks: 0,
    };
    const client = new QueryClient();
    const view = render(buildTree(client, BASE_PAGE, emptyBody));
    const slugInput = screen.getByLabelText('URL path') as HTMLInputElement;
    const mdInput = screen.getByLabelText('Markdown') as HTMLTextAreaElement;
    const saveButton = screen.getByRole('button', { name: 'Save' });
    const isSaveDisabled = () => (saveButton as HTMLButtonElement).disabled;

    // Enter A and fail entry update before createWorkspaceExternalProjectBlock runs.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

    // Null-ID refresh arrives; fix slug and retry Save and publish.
    view.rerender(buildTree(client, { ...BASE_PAGE }, { ...emptyBody }));
    fireEvent.change(slugInput, { target: { value: 'kyrian-fixed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.publishWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledTimes(1);
    expect(api.createWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
      'ws-1',
      {
        block_type: 'markdown',
        content: { markdown: 'A' },
        entry_id: 'entry-1',
        sort_order: 0,
      }
    );
    const createOrder =
      api.createWorkspaceExternalProjectBlock.mock.invocationCallOrder[0]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(createOrder).toBeLessThan(publishOrder);
  });

  it('aborts pending Save and publish on an equal-content equal-timestamp entry return', async () => {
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

    // Edit to A and click Save and publish; hold block response.
    fireEvent.change(mdInput, { target: { value: 'A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectBlock).toHaveBeenCalledWith(
        'ws-1',
        'block-x',
        { content: { markdown: 'A' } }
      )
    );

    // Switch to entry-2 (clean first visit), then return to entry-1 with Body at T.
    const secondPage: SitePage = {
      ...BASE_PAGE,
      id: 'entry-2',
      title: 'Second',
      slug: 'second',
    };
    const secondBody: SitePageBody = {
      blockId: 'block-2',
      markdown: 'Second body',
      otherBlocks: 0,
    };
    view.rerender(buildTree(client, secondPage, secondBody));
    expect(isSaveDisabled()).toBe(true);
    expect(fireEvent.click(backLink)).toBe(true);

    view.rerender(buildTree(client, { ...BASE_PAGE }, { ...BASE_BODY }));
    expect(mdInput.value).toBe('Body');
    const pendingPublish = screen.getByRole('button', { name: 'Publish' });
    expect((pendingPublish as HTMLButtonElement).disabled).toBe(true);

    // Settlement must NOT publish; editing back to A still requires rewriting A first.
    resolveBlockA();
    await waitFor(() => expect(isSaveDisabled()).toBe(false));
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();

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
      'block-x',
      { content: { markdown: 'A' } }
    );
    const blockOrder =
      api.updateWorkspaceExternalProjectBlock.mock.invocationCallOrder[1]!;
    const publishOrder =
      api.publishWorkspaceExternalProjectEntry.mock.invocationCallOrder[0]!;
    expect(blockOrder).toBeLessThan(publishOrder);
  });
});
