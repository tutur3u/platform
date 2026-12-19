// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://tuturuuu.com/slides/00000000-0000-0000-0000-000000000001"}
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarSuiteApps } from '@tuturuuu/satellite/sidebar-suite-apps';
import enLauncher from '../../../../i18n/shell-messages/en.command_launcher.json';
import viLauncher from '../../../../i18n/shell-messages/vi.command_launcher.json';

const MESSAGES = {
  en: { command_launcher: enLauncher },
  vi: { command_launcher: viLauncher },
};

const mock = vi.hoisted(() => ({
  available: [] as string[],
  workspaceIds: [] as (string | undefined)[],
}));

// Workspace app access, as the Apps launcher resolves it; the hook's own
// data loading is covered in @tuturuuu/satellite.
vi.mock(
  '../../../../../../../packages/satellite/src/components/use-apps-launcher-access',
  () => ({
    useAppsLauncherAccess:
      (_open: boolean, workspace?: { id: string } | null) =>
      (app: { slug: string }) => {
        mock.workspaceIds.push(workspace?.id);
        return mock.available.includes(app.slug) ? 'allowed' : 'blocked';
      },
  })
);

function renderSidebar(locale: 'en' | 'vi') {
  render(
    withProviders(
      locale,
      <SidebarSuiteApps
        appsLauncherOpen={false}
        currentApp="slides"
        isCollapsed={false}
        onOpenApps={() => {}}
        workspace={{ id: WORKSPACE_ID, personal: false }}
      />
    )
  );
}

const WORKSPACE_ID = '00000000-0000-0000-0000-000000000001';
const SUITE = ['documents', 'slides', 'sheets', 'forms'] as const;
const APEX_PATHS: Record<(typeof SUITE)[number], string> = {
  documents: `https://tuturuuu.com/docs/${WORKSPACE_ID}`,
  forms: `https://tuturuuu.com/forms/${WORKSPACE_ID}?source=sidebar-apps`,
  sheets: `https://tuturuuu.com/sheets/${WORKSPACE_ID}`,
  slides: `https://tuturuuu.com/slides/${WORKSPACE_ID}`,
};

function withProviders(locale: 'en' | 'vi', children: ReactNode) {
  return (
    <>
      <NextIntlClientProvider
        locale={locale}
        messages={MESSAGES[locale]}
        onError={(error) => {
          throw error;
        }}
      >
        <TooltipProvider>{children}</TooltipProvider>
      </NextIntlClientProvider>
    </>
  );
}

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
  mock.available = [];
  mock.workspaceIds = [];
});

describe('Slides sidebar Apps section', () => {
  it.each(['en', 'vi'] as const)(
    'lists the other Office apps at their apex paths in %s',
    async (locale) => {
      mock.available = [...SUITE];
      renderSidebar(locale);
      const launcher = MESSAGES[locale].command_launcher;
      const section = within(
        screen.getByRole('navigation', { name: launcher.apps })
      );
      const others = SUITE.filter((slug) => slug !== 'slides');

      await waitFor(() =>
        expect(section.getAllByRole('link')).toHaveLength(others.length)
      );
      for (const slug of others) {
        expect(
          section
            .getByRole('link', { name: launcher.app_names[slug] })
            .getAttribute('href')
        ).toBe(APEX_PATHS[slug]);
      }
      expect(
        section.queryByRole('link', {
          name: launcher.app_names.slides,
        })
      ).toBeNull();
      expect(
        section.getByRole('button', { name: launcher.all_apps })
      ).toBeTruthy();
    }
  );

  it('keeps apps hidden that the workspace cannot open', async () => {
    mock.available = ['slides', 'sheets'];
    renderSidebar('en');
    const section = within(screen.getByRole('navigation', { name: 'Apps' }));

    await waitFor(() => expect(section.getAllByRole('link')).toHaveLength(1));
    expect(section.getByRole('link').getAttribute('data-app-slug')).toBe(
      'sheets'
    );
    expect(new Set(mock.workspaceIds)).toEqual(new Set([WORKSPACE_ID]));
  });
});
