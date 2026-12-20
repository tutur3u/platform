// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { WikiSpaceSummary } from '@tuturuuu/internal-api/wiki';
import {
  rewriteWikiMarkdown,
  wikiPageHrefFactory,
} from '@tuturuuu/ui/wiki/wiki-markdown';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../messages/en.json';
import {
  translateLegacyWikiHref,
  WikiMarkdownClient,
} from './wiki-markdown-client';
import { wikiMarkdownInternalPrefixes } from '../_lib/routes';
import { WikiSpaceShellFrame } from './wiki-space-shell-frame';
import { WikiWorkspaceShell } from './wiki-workspace-shell';

const mocks = vi.hoisted(() => ({
  pathname: '/ws-1/handbook/alpha',
  navigate: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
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
];

const PAGES = [
  { id: 'p-1', path: 'guides', title: 'Guides', position: 1000, revision: 1 },
  {
    id: 'p-2',
    path: 'guides/setup',
    title: 'Setup',
    position: 1000,
    revision: 1,
  },
  { id: 'p-3', path: 'alpha', title: 'Alpha', position: 2000, revision: 1 },
  { id: 'p-4', path: 'beta', title: 'Beta', position: 3000, revision: 1 },
];

afterEach(() => {
  cleanup();
  delete (globalThis as Record<string, unknown>).__tuturuuuAppBase;
});

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<string, unknown>).__tuturuuuAppBase = '/wiki';
  mocks.pathname = '/ws-1/handbook/alpha';
});

describe('Wiki client navigation (sidebar + inline links + back/forward)', () => {
  it('routes sidebar and inline wikilinks via BridgeLink with 0 document reloads, 0 shell remounts, and preserved modified clicks', () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const renderView = (activePath: string, title: string, body: string) => {
      const contentBase = '/wiki/ws-1';
      const rewritten = rewriteWikiMarkdown(
        body,
        'handbook',
        wikiPageHrefFactory(contentBase, 'handbook')
      );
      return (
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
                activePath={activePath}
                data={{
                  wsId: 'ws-1',
                  space: {
                    slug: 'handbook',
                    title: 'Handbook',
                    visibility: 'workspace',
                  },
                  pages: PAGES,
                  canEdit: true,
                }}
                ws="ws-1"
              >
                <article>
                  <h1>{title}</h1>
                  <WikiMarkdownClient
                    internalPrefixes={[`${contentBase}/`]}
                    markdown={rewritten}
                  />
                </article>
              </WikiSpaceShellFrame>
            </WikiWorkspaceShell>
          </QueryClientProvider>
        </NextIntlClientProvider>
      );
    };

    const { container, rerender } = render(
      renderView(
        'alpha',
        'Alpha',
        'Read [[beta|Next page]] or [External](https://example.com) or [Top](#wiki-heading-top).'
      )
    );

    const aside = container.querySelector('aside')!;
    const scrollBox = screen.getByTestId('wiki-sidebar-tree-scroll');
    // Expand tree node and set scrollTop
    fireEvent.click(aside.querySelector('button[aria-expanded="false"]')!);
    expect(within(aside).getByText('Setup')).toBeTruthy();
    scrollBox.scrollTop = 95;

    // 1. Sidebar plain left-click -> router.navigate (0 document reloads!)
    const sidebarBeta = within(aside).getByRole('link', { name: 'Beta' });
    const sidebarClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    sidebarBeta.dispatchEvent(sidebarClick);
    expect(sidebarClick.defaultPrevented).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith({
      href: '/wiki/ws-1/handbook/beta',
      replace: undefined,
      resetScroll: true,
    });
    expect(mocks.closeOnMobile).toHaveBeenCalledTimes(1);

    // 2. Sidebar modified clicks (Cmd, Ctrl, middle) -> NOT intercepted (new tab!)
    mocks.navigate.mockClear();
    mocks.closeOnMobile.mockClear();
    for (const init of [
      { button: 0, metaKey: true },
      { button: 0, ctrlKey: true },
      { button: 0, shiftKey: true },
      { button: 1 },
    ]) {
      const ev = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        ...init,
      });
      sidebarBeta.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.closeOnMobile).not.toHaveBeenCalled();

    // 3. Inline [[wikilink]] plain left-click -> router.navigate (0 document reloads!)
    const article = container.querySelector('article')!;
    const inlineBeta = within(article).getByRole('link', { name: 'Next page' });
    const inlineClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    inlineBeta.dispatchEvent(inlineClick);
    expect(inlineClick.defaultPrevented).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith({
      href: '/wiki/ws-1/handbook/beta',
      replace: undefined,
      resetScroll: true,
    });

    // 4. Inline modified click & external link -> NOT intercepted
    mocks.navigate.mockClear();
    const inlineCmd = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
      metaKey: true,
    });
    inlineBeta.dispatchEvent(inlineCmd);
    expect(inlineCmd.defaultPrevented).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();

    const extLink = within(article).getByRole('link', { name: 'External' });
    expect(extLink.getAttribute('target')).toBe('_blank');
    const extClick = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    extLink.dispatchEvent(extClick);
    expect(mocks.navigate).not.toHaveBeenCalled();

    // 5. Simulate router transition to beta and back to alpha -> 0 shell remounts
    mocks.pathname = '/ws-1/handbook/beta';
    rerender(renderView('beta', 'Beta', 'Back to [[alpha|Alpha page]].'));
    expect(container.querySelector('aside')).toBe(aside);
    expect(screen.getByTestId('wiki-sidebar-tree-scroll')).toBe(scrollBox);
    expect(scrollBox.scrollTop).toBe(95);
    expect(within(aside).getByText('Setup')).toBeTruthy();
    expect(
      within(aside)
        .getByRole('link', { name: 'Beta' })
        .getAttribute('aria-current')
    ).toBe('page');

    // Back transition to alpha
    mocks.pathname = '/ws-1/handbook/alpha';
    rerender(renderView('alpha', 'Alpha', 'Restored alpha body.'));
    expect(container.querySelector('aside')).toBe(aside);
    expect(
      within(aside)
        .getByRole('link', { name: 'Alpha' })
        .getAttribute('aria-current')
    ).toBe('page');
  });

  it('keeps explicit target="_blank" internal HTML links on native navigation without router.navigate', () => {
    const { container } = render(
      <WikiMarkdownClient
        internalPrefixes={['/wiki/ws-1/']}
        markdown='<a href="/wiki/ws-1/handbook/beta" target="_blank">Blank</a>'
      />
    );
    const anchor = container.querySelector('a')!;
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
    expect(anchor.getAttribute('href')).toBe('/wiki/ws-1/handbook/beta');

    const ev = new MouseEvent('click', {
      button: 0,
      bubbles: true,
      cancelable: true,
    });
    anchor.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'unlocalized legacy Web page link',
      prefixes: ['/wiki/ws-1/', '/ws-1/wiki/'],
      input: '/ws-1/wiki/handbook/beta',
      expected: '/wiki/ws-1/handbook/beta',
    },
    {
      label: 'unlocalized legacy Web link with query and hash',
      prefixes: ['/wiki/ws-1/', '/ws-1/wiki/'],
      input: '/ws-1/wiki/handbook/beta?view=1#top',
      expected: '/wiki/ws-1/handbook/beta?view=1#top',
    },
    {
      label: 'legacy Web root link',
      prefixes: ['/wiki/ws-1/', '/ws-1/wiki/'],
      input: '/ws-1/wiki',
      expected: '/wiki/ws-1',
    },
    {
      label: 'localized legacy Web page link',
      prefixes: ['/wiki/en/ws-1/', '/en/ws-1/wiki/'],
      input: '/en/ws-1/wiki/handbook/beta',
      expected: '/wiki/en/ws-1/handbook/beta',
    },
    {
      label: 'already-mounted satellite link',
      prefixes: ['/wiki/ws-1/', '/ws-1/wiki/'],
      input: '/wiki/ws-1/handbook/beta',
      expected: '/wiki/ws-1/handbook/beta',
    },
    {
      label: 'mounted space literally named wiki',
      prefixes: ['/wiki/ws-1/', '/ws-1/wiki/'],
      input: '/wiki/ws-1/wiki/beta',
      expected: '/wiki/ws-1/wiki/beta',
    },
  ])('maps $label to $expected', ({ prefixes, input, expected }) => {
    expect(translateLegacyWikiHref(input, prefixes)).toBe(expected);
  });

  it('translates legacy Web links in WikiMarkdownClient before BridgeLink routing', () => {
    const { container } = render(
      <WikiMarkdownClient
        internalPrefixes={['/wiki/ws-1/', '/ws-1/wiki/']}
        markdown="[Reader](/ws-1/wiki/handbook/beta)"
      />
    );
    const anchor = container.querySelector('a')!;
    expect(anchor.getAttribute('href')).toBe('/wiki/ws-1/handbook/beta');

    const ev = new MouseEvent('click', {
      button: 0,
      bubbles: true,
      cancelable: true,
    });
    anchor.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith({
      href: '/wiki/ws-1/handbook/beta',
      replace: undefined,
      resetScroll: true,
    });
  });

  it('rejects network-path URLs before normalization and maps localized legacy links using the real reader prefixes', () => {
    const readerPrefixes = wikiMarkdownInternalPrefixes(
      '/wiki/ws-1',
      '/ws-1',
      '/api/v1/workspaces/ws-1/wiki/spaces/handbook/assets'
    );
    const { container } = render(
      <WikiMarkdownClient
        internalPrefixes={readerPrefixes}
        markdown={[
          '[VI](/vi/ws-1/wiki/handbook/beta)',
          '',
          '[EN](/en/ws-1/wiki/handbook/beta)',
          '',
          '[Plain](/ws-1/wiki/handbook/beta)',
          '',
          '[Encoded](/ws-1/wiki/wiki/%62eta)',
          '',
          '[Network](//host/ws-1/wiki/beta)',
        ].join('\n')}
      />
    );

    const anchors = Array.from(container.querySelectorAll('a'));
    const byText = new Map(
      anchors.map((anchor) => [anchor.textContent, anchor.getAttribute('href')])
    );

    expect(byText.get('VI')).toBe('/wiki/vi/ws-1/handbook/beta');
    expect(byText.get('EN')).toBe('/wiki/en/ws-1/handbook/beta');
    expect(byText.get('Plain')).toBe('/wiki/ws-1/handbook/beta');
    expect(byText.get('Encoded')).toBe('/wiki/ws-1/wiki/%62eta');
    // Network-path URL MUST render as non-clickable text, never normalized into /wiki/ws-1/beta.
    expect(byText.has('Network')).toBe(false);
    expect(container.textContent).toContain('Network');
  });

  it('drops control-character, entity, percent-encoded, and backslash network paths on href and src while keeping HTTPS and valid local URLs', () => {
    const prefs = wikiMarkdownInternalPrefixes(
      '/wiki/ws-1',
      '/ws-1',
      '/api/assets'
    );
    const obfuscatedStarts = [
      '//',
      '/%2F/',
      '/\\/',
      '\\\\',
      '/\t/',
      '/&#9;/',
      '/\n/',
      '/\r/',
      '/%09/',
      '/%0a/',
      '/%0d/',
      '/%5C/',
      '/\\',
      '\\/',
    ];
    for (const start of obfuscatedStarts) {
      const url = `${start}host.invalid/ws-1/wiki/beta`;
      for (const md of [
        `<a href="${url}">anchor</a>\n\n<img alt="image" src="${url}">`,
        `[anchor](${url})\n\n![image](${url})`,
      ]) {
        const { container, unmount } = render(
          <WikiMarkdownClient internalPrefixes={prefs} markdown={md} />
        );
        const values = Array.from(container.querySelectorAll('a,img')).map(
          (el) => el.getAttribute('href') ?? el.getAttribute('src')
        );
        expect(values.filter(Boolean), `${start} :: ${md}`).toEqual([]);
        unmount();
      }
    }

    const { container: extContainer, unmount: unmountExt } = render(
      <WikiMarkdownClient
        internalPrefixes={prefs}
        markdown={
          '<a href="HTTPS://host.invalid/ws-1/wiki/beta">ext</a>\n\n<img alt="ext-img" src="HTTPS://host.invalid/ws-1/wiki/beta">'
        }
      />
    );
    expect(
      extContainer.querySelector('a')?.getAttribute('href')?.toLowerCase()
    ).toBe('https://host.invalid/ws-1/wiki/beta');
    expect(
      extContainer.querySelector('img')?.getAttribute('src')?.toLowerCase()
    ).toBe('https://host.invalid/ws-1/wiki/beta');
    unmountExt();

    const { container: okContainer, unmount: unmountOk } = render(
      <WikiMarkdownClient
        internalPrefixes={prefs}
        markdown={
          '<a href="/ws-1/wiki/beta">ok</a>\n\n<img src="/api/assets/page.png" alt="ok">'
        }
      />
    );
    expect(okContainer.querySelector('a')?.getAttribute('href')).toBe(
      '/wiki/ws-1/beta'
    );
    expect(okContainer.querySelector('img')?.getAttribute('src')).toBe(
      '/api/assets/page.png'
    );
    unmountOk();
  });
});
