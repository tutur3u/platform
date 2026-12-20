// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WikiSpaceSummary } from '@tuturuuu/internal-api/wiki';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../messages/en.json';
import { WikiPageEditor } from './wiki-page-editor';
import { WikiSpaceShellFrame } from './wiki-space-shell-frame';
import { WikiWorkspaceShell } from './wiki-workspace-shell';

const mocks = vi.hoisted(() => ({
  pathname: '/ws-1/handbook/alpha/_edit',
  navigate: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  getSpace: vi.fn(),
  listSpaces: vi.fn(),
  archivePage: vi.fn(),
  movePage: vi.fn(),
  closeOnMobile: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({
    navigate: mocks.navigate,
    preloadRoute: vi.fn().mockResolvedValue(undefined),
    options: { defaultPreload: false },
  }),
}));

vi.mock('next/link', async () => ({
  default: (await import('@tuturuuu/start-bridge/next/link')).default,
}));

vi.mock('@/i18n/routing', async () => ({
  Link: (await import('@tuturuuu/start-bridge/next/link')).default,
  usePathname: () => mocks.pathname,
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
  }),
}));

vi.mock('@tuturuuu/satellite/workspace-actions', () => ({
  fetchSatelliteWorkspaces: vi.fn().mockResolvedValue([]),
}));

vi.mock('@tuturuuu/ui/custom/workspace-select', () => ({
  WorkspaceSelect: () => <div data-testid="workspace-select" />,
}));

vi.mock('@tuturuuu/satellite/sidebar-structure', () => ({
  SidebarStructure: ({
    children,
    sidebarContentAfter,
  }: {
    children: ReactNode;
    sidebarContentAfter?:
      | ReactNode
      | ((opts: {
          isCollapsed: boolean;
          closeOnMobile: () => void;
          expandSidebar: () => void;
          setIsCollapsed: () => void;
        }) => ReactNode);
  }) => {
    const extra =
      typeof sidebarContentAfter === 'function'
        ? sidebarContentAfter({
            isCollapsed: false,
            closeOnMobile: mocks.closeOnMobile,
            expandSidebar: vi.fn(),
            setIsCollapsed: vi.fn(),
          })
        : sidebarContentAfter;
    return (
      <div data-testid="satellite-shell">
        <aside data-testid="single-satellite-sidebar">{extra}</aside>
        <main>{children}</main>
      </div>
    );
  },
}));

vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (val: string) => void;
    children: ReactNode;
  }) => (
    <select
      aria-label="Wiki space"
      data-testid="wiki-space-selector"
      onChange={(event) => onValueChange(event.target.value)}
      value={value}
    >
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock('@tuturuuu/ui/wiki/wiki-markdown-editor', () => ({
  WikiMarkdownEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (next: string) => void;
  }) => (
    <textarea
      data-testid="wiki-editor-body"
      onChange={(event) => onChange(event.target.value)}
      value={value}
    />
  ),
}));

vi.mock('@tuturuuu/ui/wiki/wiki-template-picker', () => ({
  WikiTemplatePicker: () => null,
}));

vi.mock('./wiki-queries', async (load) => {
  const actual = await load<typeof import('./wiki-queries')>();
  return {
    ...actual,
    wikiClient: () => ({
      listSpaces: mocks.listSpaces,
      getSpace: mocks.getSpace,
      reorderPages: vi.fn(),
      archivePage: mocks.archivePage,
      movePage: mocks.movePage,
      uploadAsset: vi.fn(),
      search: vi.fn(),
    }),
  };
});

const SPACES: WikiSpaceSummary[] = [
  {
    id: 'space-1',
    ws_id: 'ws-1',
    slug: 'handbook',
    title: 'Handbook',
    description: '',
    icon: null,
    visibility: 'workspace',
    has_share_link: false,
    updated_at: '2026-01-01T00:00:00Z',
    access: { canRead: true, canEdit: true, canManage: true },
  },
  {
    id: 'space-2',
    ws_id: 'ws-1',
    slug: 'runbooks',
    title: 'Runbooks',
    description: '',
    icon: null,
    visibility: 'workspace',
    has_share_link: false,
    updated_at: '2026-01-01T00:00:00Z',
    access: { canRead: true, canEdit: true, canManage: true },
  },
];

const PAGES = [
  { id: 'p-1', path: 'alpha', title: 'Alpha', position: 1000, revision: 1 },
  { id: 'p-2', path: 'beta', title: 'Beta', position: 2000, revision: 1 },
];

const NESTED_PAGES = [
  { id: 'p-docs', path: 'docs', title: 'Docs', position: 1000, revision: 1 },
  {
    id: 'p-alpha',
    path: 'docs/alpha',
    title: 'Alpha',
    position: 2000,
    revision: 1,
  },
  { id: 'p-beta', path: 'beta', title: 'Beta', position: 3000, revision: 1 },
];

function renderEditorShell(
  initial: {
    path: string;
    title: string;
    body: string;
    revision: number;
  } | null,
  options?: {
    activePath?: string;
    pages?: typeof PAGES;
    parentPath?: string;
  }
) {
  const pages = options?.pages ?? PAGES;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <QueryClientProvider client={queryClient}>
        <WikiWorkspaceShell
          actions={null}
          defaultCollapsed={false}
          initialSpaces={SPACES}
          notificationPopover={null}
          userPopover={null}
          workspace={{
            id: 'ws-1',
            name: 'Synth',
            personal: false,
            tier: 'PRO',
          }}
          ws="ws-1"
          wsId="ws-1"
        >
          <WikiSpaceShellFrame
            activePath={options?.activePath}
            data={{
              wsId: 'ws-1',
              space: SPACES[0]!,
              pages,
              canEdit: true,
            }}
            ws="ws-1"
          >
            <WikiPageEditor
              existingPaths={pages.map((page) => page.path)}
              initial={initial}
              parentPath={options?.parentPath}
              spaceSlug="handbook"
              ws="ws-1"
              wsId="ws-1"
            />
          </WikiSpaceShellFrame>
        </WikiWorkspaceShell>
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = '/ws-1/handbook/alpha/_edit';
  mocks.listSpaces.mockResolvedValue({ spaces: SPACES });
  mocks.getSpace.mockResolvedValue({ space: SPACES[0], pages: PAGES });
});

afterEach(() => {
  cleanup();
});

describe('Wiki unsaved editor navigation guard (satellite app)', () => {
  it('blocks dirty tree navigation until confirmed, preserving draft on cancel and navigating on discard', async () => {
    renderEditorShell({
      path: 'alpha',
      title: 'Alpha',
      body: 'Original body',
      revision: 1,
    });

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Alpha draft' } });

    const betaLink = screen.getByRole('link', { name: 'Beta' });
    fireEvent.click(betaLink);

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titleInput.value).toBe('Alpha draft');
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(betaLink);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/handbook/beta');
  });

  it('guards dirty space selector changes on cancel and navigates on discard', async () => {
    mocks.pathname = '/ws-1/handbook/_new';
    renderEditorShell(null);

    const bodyInput = screen.getByTestId(
      'wiki-editor-body'
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyInput, { target: { value: 'New unsaved notes' } });

    const selector = screen.getByTestId('wiki-space-selector');
    fireEvent.change(selector, { target: { value: 'runbooks' } });

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(bodyInput.value).toBe('New unsaved notes');
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.change(selector, { target: { value: 'runbooks' } });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/runbooks');
  });

  it('allows clean tree and space selector navigation without prompting, and keeps modified clicks native', () => {
    renderEditorShell({
      path: 'alpha',
      title: 'Alpha',
      body: 'Original body',
      revision: 1,
    });

    const betaLink = screen.getByRole('link', { name: 'Beta' });
    fireEvent.click(betaLink);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.navigate).toHaveBeenCalledWith({
      href: '/ws-1/handbook/beta',
      replace: undefined,
      resetScroll: true,
    });

    const selector = screen.getByTestId('wiki-space-selector');
    fireEvent.change(selector, { target: { value: 'runbooks' } });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/runbooks');

    // Modified clicks remain native even when dirty.
    mocks.navigate.mockClear();
    mocks.push.mockClear();
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Edited' },
    });
    fireEvent.click(betaLink, { metaKey: true });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('guards tree Move and Archive on the active dirty page before opening destructive dialogs', async () => {
    renderEditorShell({
      path: 'alpha',
      title: 'Alpha',
      body: 'Original body',
      revision: 1,
    });

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Unsaved Alpha' } });

    const openAlphaMenu = () => {
      if (screen.queryByRole('menu')) return;
      fireEvent.keyDown(
        screen.getByRole('button', { name: 'More actions for Alpha' }),
        { key: 'Enter' }
      );
    };

    // Guard Archive on active page: cancel preserves draft and skips Archive dialog.
    openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByText('Archive Alpha?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Unsaved Alpha');
    expect(screen.queryByText('Archive Alpha?')).toBeNull();

    // Confirming discard proceeds to the Archive dialog.
    openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('Archive Alpha?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Guard Move on active page: cancel skips Move dialog.
    openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('guards fallback WikiSpaceShellFrame title and New page links when dirty', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
        <QueryClientProvider client={queryClient}>
          <WikiSpaceShellFrame
            activePath="alpha"
            data={{
              wsId: 'ws-1',
              space: SPACES[0]!,
              pages: PAGES,
              canEdit: true,
            }}
            ws="ws-1"
          >
            <WikiPageEditor
              existingPaths={['alpha', 'beta']}
              initial={{
                path: 'alpha',
                title: 'Alpha',
                body: 'Original body',
                revision: 1,
              }}
              spaceSlug="handbook"
              ws="ws-1"
              wsId="ws-1"
            />
          </WikiSpaceShellFrame>
        </QueryClientProvider>
      </NextIntlClientProvider>
    );

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Fallback draft' },
    });

    fireEvent.click(screen.getByRole('link', { name: 'Handbook' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    fireEvent.click(screen.getByRole('link', { name: 'New page' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/handbook/_new');
  });

  it('guards Move and Archive of the direct parent on dirty _new?parent=... drafts', async () => {
    mocks.pathname = '/ws-1/handbook/_new';
    renderEditorShell(null, {
      activePath: 'docs/alpha',
      pages: NESTED_PAGES,
      parentPath: 'docs/alpha',
    });

    const bodyInput = screen.getByTestId(
      'wiki-editor-body'
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyInput, {
      target: { value: 'Unsaved child under Alpha' },
    });

    const openAlphaMenu = async () => {
      if (screen.queryByRole('menu')) return;
      fireEvent.keyDown(
        await screen.findByRole('button', { name: 'More actions for Alpha' }),
        { key: 'Enter' }
      );
    };

    // Archive direct parent: cancel keeps draft and triggers zero mutations.
    await openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByText('Archive Alpha?')).toBeNull();
    expect(mocks.archivePage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(bodyInput.value).toBe('Unsaved child under Alpha');
    expect(screen.queryByText('Archive Alpha?')).toBeNull();
    expect(mocks.archivePage).not.toHaveBeenCalled();

    // Discard opens Archive dialog for direct parent.
    await openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('Archive Alpha?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Move direct parent: cancel skips Move dialog; discard opens it.
    await openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.movePage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(bodyInput.value).toBe('Unsaved child under Alpha');
    expect(screen.queryByRole('dialog')).toBeNull();

    await openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('guards Archive of an ancestor on dirty _new?parent=... drafts', async () => {
    mocks.pathname = '/ws-1/handbook/_new';
    renderEditorShell(null, {
      activePath: 'docs/alpha',
      pages: NESTED_PAGES,
      parentPath: 'docs/alpha',
    });

    const bodyInput = screen.getByTestId(
      'wiki-editor-body'
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyInput, {
      target: { value: 'Unsaved child under Docs/Alpha' },
    });

    const openDocsMenu = async () => {
      if (screen.queryByRole('menu')) return;
      fireEvent.keyDown(
        await screen.findByRole('button', { name: 'More actions for Docs' }),
        { key: 'Enter' }
      );
    };

    // Archive ancestor: cancel keeps draft and skips Archive dialog.
    await openDocsMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByText('Archive Docs?')).toBeNull();
    expect(mocks.archivePage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(bodyInput.value).toBe('Unsaved child under Docs/Alpha');
    expect(screen.queryByText('Archive Docs?')).toBeNull();

    // Discard opens Archive dialog for ancestor.
    await openDocsMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('Archive Docs?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('guards Move of an ancestor on dirty _new?parent=... drafts', async () => {
    mocks.pathname = '/ws-1/handbook/_new';
    renderEditorShell(null, {
      activePath: 'docs/alpha',
      pages: NESTED_PAGES,
      parentPath: 'docs/alpha',
    });

    const bodyInput = screen.getByTestId(
      'wiki-editor-body'
    ) as HTMLTextAreaElement;
    fireEvent.change(bodyInput, {
      target: { value: 'Unsaved child under Docs/Alpha' },
    });

    const openDocsMenu = async () => {
      if (screen.queryByRole('menu')) return;
      fireEvent.keyDown(
        await screen.findByRole('button', { name: 'More actions for Docs' }),
        { key: 'Enter' }
      );
    };

    // Move ancestor: cancel skips Move dialog; discard opens it.
    await openDocsMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.movePage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(bodyInput.value).toBe('Unsaved child under Docs/Alpha');
    expect(screen.queryByRole('dialog')).toBeNull();

    await openDocsMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
