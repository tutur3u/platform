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
import type { SitePage, SitePageBody } from '@/lib/site/site-model';
import messages from '../../../../../../../../messages/en.json';
import type * as SiteActionsModule from './site-actions';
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

const probeState = vi.hoisted(() => ({
  capturedBeforeBlockWrite: null as (() => void) | null,
}));

vi.mock('@tuturuuu/internal-api/external-projects', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: toastMocks }));

vi.mock('./site-actions', async () => {
  const actual = await vi.importActual<typeof SiteActionsModule>(
    './site-actions'
  );
  return {
    ...actual,
    saveSitePage: (
      wsId: string,
      entryId: string,
      fields: SiteActionsModule.SitePageFields,
      body: SitePageBody,
      options?: SiteActionsModule.SaveSitePageOptions
    ) => {
      probeState.capturedBeforeBlockWrite = options?.beforeBlockWrite ?? null;
      return actual.saveSitePage(wsId, entryId, fields, body, options);
    },
  };
});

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

function LayoutProbeHarness({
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

beforeEach(() => {
  vi.resetAllMocks();
  probeState.capturedBeforeBlockWrite = null;
  api.updateWorkspaceExternalProjectEntry.mockResolvedValue({});
  api.updateWorkspaceExternalProjectBlock.mockResolvedValue({});
  api.publishWorkspaceExternalProjectEntry.mockResolvedValue({});
});

afterEach(cleanup);

describe('SitePageEditor commit-phase layout guard probe', () => {
  it('rejects stale beforeBlockWrite synchronously inside parent useLayoutEffect on Y and structured commits', async () => {
    // Variant A: X -> Y commit must invalidate beforeBlockWrite before passive effects.
    let resolveEntryA!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntryA = resolve;
        })
    );
    const clientA = new QueryClient();
    const viewA = render(
      <LayoutProbeHarness
        body={BASE_BODY}
        client={clientA}
        editsBody
        page={BASE_PAGE}
      />
    );
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'C' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(1)
    );
    expect(probeState.capturedBeforeBlockWrite).toBeTypeOf('function');

    let probedA = false;
    let rejectedInLayoutA = false;
    viewA.rerender(
      <LayoutProbeHarness
        body={{ blockId: 'block-y', markdown: 'Y', otherBlocks: 1 }}
        client={clientA}
        editsBody
        onLayoutCommit={() => {
          if (!probedA) {
            probedA = true;
            try {
              probeState.capturedBeforeBlockWrite?.();
            } catch {
              rejectedInLayoutA = true;
            }
            resolveEntryA();
          }
        }}
        page={{ ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' }}
      />
    );
    expect(rejectedInLayoutA).toBe(true);
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
    viewA.unmount();

    // Variant B: X -> structured commit must reject synchronously inside layout commit.
    probeState.capturedBeforeBlockWrite = null;
    let resolveEntryB!: () => void;
    api.updateWorkspaceExternalProjectEntry.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEntryB = resolve;
        })
    );
    const clientB = new QueryClient();
    const viewB = render(
      <LayoutProbeHarness
        body={BASE_BODY}
        client={clientB}
        editsBody
        page={BASE_PAGE}
      />
    );
    fireEvent.change(screen.getByLabelText('Markdown'), {
      target: { value: 'C' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() =>
      expect(api.updateWorkspaceExternalProjectEntry).toHaveBeenCalledTimes(2)
    );
    expect(probeState.capturedBeforeBlockWrite).toBeTypeOf('function');

    let probedB = false;
    let rejectedInLayoutB = false;
    viewB.rerender(
      <LayoutProbeHarness
        body={{ blockId: null, markdown: '', otherBlocks: 1 }}
        client={clientB}
        editsBody={false}
        onLayoutCommit={() => {
          if (!probedB) {
            probedB = true;
            try {
              probeState.capturedBeforeBlockWrite?.();
            } catch {
              rejectedInLayoutB = true;
            }
            resolveEntryB();
          }
        }}
        page={{ ...BASE_PAGE, updatedAt: '2026-12-19T00:02:00Z' }}
      />
    );
    expect(rejectedInLayoutB).toBe(true);
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
    expect(api.updateWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.createWorkspaceExternalProjectBlock).not.toHaveBeenCalled();
    expect(api.publishWorkspaceExternalProjectEntry).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
  });
});
