// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://tuturuuu.com/docs/internal"}
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OFFICE_SUITE_APP_SLUGS,
  type OfficeSuiteAppSlug,
  SidebarSuiteApps,
} from './sidebar-suite-apps';

const mock = vi.hoisted(() => ({
  load: vi.fn(),
  actor: { actorId: 'actor-a', assertActive: vi.fn() },
}));

vi.mock('@tuturuuu/internal-api/settings', () => ({
  getWorkspaceAppAccess: mock.load,
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  useWorkspaceActor: () => mock.actor,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    ({
      all_apps: 'All apps',
      apps: 'Apps',
      'app_names.documents': 'Docs',
      'app_names.forms': 'Forms',
      'app_names.sheets': 'Sheets',
      'app_names.slides': 'Slides',
    })[key] ?? key,
}));

const WORKSPACE_ID = '00000000-0000-0000-0000-000000000001';
const TITLES: Record<OfficeSuiteAppSlug, string> = {
  documents: 'Docs',
  forms: 'Forms',
  sheets: 'Sheets',
  slides: 'Slides',
};
const APEX_PATHS: Record<OfficeSuiteAppSlug, string> = {
  documents: `https://tuturuuu.com/docs/${WORKSPACE_ID}`,
  forms: `https://tuturuuu.com/forms/${WORKSPACE_ID}?source=sidebar-apps`,
  sheets: `https://tuturuuu.com/sheets/${WORKSPACE_ID}`,
  slides: `https://tuturuuu.com/slides/${WORKSPACE_ID}`,
};

function renderSection({
  currentApp,
  isCollapsed = false,
  onOpenApps = vi.fn(),
}: {
  currentApp: OfficeSuiteAppSlug;
  isCollapsed?: boolean;
  onOpenApps?: () => void;
}) {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SidebarSuiteApps
          appsLauncherOpen={false}
          currentApp={currentApp}
          isCollapsed={isCollapsed}
          onOpenApps={onOpenApps}
          workspace={{ id: WORKSPACE_ID, personal: false }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  return {
    client,
    section: within(screen.getByRole('navigation', { name: 'Apps' })),
  };
}

const accessKey = ['apps-launcher-access', 'actor-a', WORKSPACE_ID];

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv(
    'NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS',
    'docs-app,slides,sheets,forms'
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  mock.load.mockReset();
});

describe('Office suite sidebar Apps section', () => {
  it.each(OFFICE_SUITE_APP_SLUGS)(
    'lists the other suite apps at their apex paths in %s',
    async (currentApp) => {
      mock.load.mockResolvedValue({ available: [...OFFICE_SUITE_APP_SLUGS] });
      const { section } = renderSection({ currentApp });
      const others = OFFICE_SUITE_APP_SLUGS.filter(
        (slug) => slug !== currentApp
      );

      await waitFor(() =>
        expect(section.getAllByRole('link')).toHaveLength(others.length)
      );
      for (const slug of others) {
        expect(
          section.getByRole('link', { name: TITLES[slug] }).getAttribute('href')
        ).toBe(APEX_PATHS[slug]);
      }
      expect(
        section.queryByRole('link', { name: TITLES[currentApp] })
      ).toBeNull();
      expect(mock.load).toHaveBeenCalledWith(WORKSPACE_ID);
    }
  );

  it('keeps apps the workspace cannot open hidden', async () => {
    mock.load.mockResolvedValue({ available: ['documents', 'slides'] });
    const { section } = renderSection({ currentApp: 'documents' });

    await waitFor(() =>
      expect(section.getByRole('link', { name: 'Slides' })).toBeTruthy()
    );
    expect(section.queryByRole('link', { name: 'Sheets' })).toBeNull();
    expect(section.queryByRole('link', { name: 'Forms' })).toBeNull();
  });

  it('shows no app while access is loading or unavailable', async () => {
    let fail: (error: Error) => void = () => {};
    mock.load.mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      })
    );
    const { client, section } = renderSection({ currentApp: 'slides' });
    expect(section.queryAllByRole('link')).toHaveLength(0);

    fail(new Error('offline'));
    await waitFor(() =>
      expect(client.getQueryState(accessKey)?.status).toBe('error')
    );
    expect(section.queryAllByRole('link')).toHaveLength(0);
    expect(section.getByRole('button', { name: 'All apps' })).toBeTruthy();
  });

  it('keeps the listed apps during a background refetch', async () => {
    mock.load.mockResolvedValue({ available: [...OFFICE_SUITE_APP_SLUGS] });
    const { client, section } = renderSection({ currentApp: 'documents' });
    await waitFor(() => expect(section.getAllByRole('link')).toHaveLength(3));

    mock.load.mockReturnValue(new Promise(() => {}));
    void client.refetchQueries({ queryKey: accessKey });
    await waitFor(() =>
      expect(client.getQueryState(accessKey)?.fetchStatus).toBe('fetching')
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(section.getAllByRole('link')).toHaveLength(3);
  });

  it('never lists apps merged into Meet, Wiki or Worlds', async () => {
    mock.load.mockResolvedValue({
      available: [
        ...OFFICE_SUITE_APP_SLUGS,
        'parley',
        'lettin',
        'hive',
        'mind',
      ],
    });
    const { section } = renderSection({ currentApp: 'forms' });
    await waitFor(() => expect(section.getAllByRole('link')).toHaveLength(3));
    const slugs = section
      .getAllByRole('link')
      .map((link) => link.getAttribute('data-app-slug'));
    expect(slugs).toEqual(['documents', 'slides', 'sheets']);
  });

  it('opens the apps launcher from All apps', () => {
    mock.load.mockResolvedValue({ available: [] });
    const onOpenApps = vi.fn();
    const { section } = renderSection({ currentApp: 'sheets', onOpenApps });
    const allApps = section.getByRole('button', { name: 'All apps' });
    expect(allApps.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(allApps);
    expect(onOpenApps).toHaveBeenCalledOnce();
  });

  it('names icon-only items in the collapsed rail', async () => {
    mock.load.mockResolvedValue({ available: [...OFFICE_SUITE_APP_SLUGS] });
    const { section } = renderSection({
      currentApp: 'documents',
      isCollapsed: true,
    });
    await waitFor(() =>
      expect(section.getByRole('link', { name: 'Forms' })).toBeTruthy()
    );
    expect(section.getByRole('button', { name: 'All apps' })).toBeTruthy();
  });

  describe('in the desktop app, which draws the apps itself', () => {
    const root = document.documentElement;
    const style = document.createElement('style');
    style.textContent = readFileSync(
      resolve(__dirname, '../../../ui/src/desktop-shell.css'),
      'utf8'
    );
    const shown = (element: Element) => {
      for (let at: Element | null = element; at; at = at.parentElement)
        if (getComputedStyle(at).display === 'none') return false;
      return true;
    };

    beforeEach(() => {
      document.head.append(style);
      root.setAttribute('data-desktop-shell', 'apps');
    });
    afterEach(() => {
      style.remove();
      root.removeAttribute('data-desktop-shell');
    });

    it('leaves no "Apps" heading over an empty section', () => {
      mock.load.mockReturnValue(new Promise(() => {}));
      renderSection({ currentApp: 'documents' });
      const heading = screen.getByText('Apps');
      expect(shown(heading)).toBe(false);
      root.removeAttribute('data-desktop-shell');
      expect(shown(heading)).toBe(true);
    });

    it('keeps the heading and the other office apps', async () => {
      mock.load.mockResolvedValue({ available: ['documents', 'slides'] });
      const { section } = renderSection({ currentApp: 'documents' });
      expect(await section.findByRole('link', { name: 'Slides' })).toBeTruthy();
      expect(shown(screen.getByText('Apps'))).toBe(true);
      expect(section.queryByRole('button', { name: 'All apps' })).toBeNull();
    });
  });
});
