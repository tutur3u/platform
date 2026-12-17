// @vitest-environment-options {"url":"https://tuturuuu.com/personal"}
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { APP_OPEN_MODE_PREFERENCE_KEY } from './apps-launcher-preference';
import {
  renderAppsLauncherDialog,
  setupAppsLauncherTestEnvironment,
  teardownAppsLauncherTestEnvironment,
} from './apps-launcher-test-utils';

vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => <a {...props} data-router-link="" />,
}));

beforeEach(setupAppsLauncherTestEnvironment);
afterEach(() => {
  teardownAppsLauncherTestEnvironment();
  vi.unstubAllEnvs();
});

it.each([
  { mounts: '', workspace: undefined, workspacePath: 'personal' },
  {
    mounts: 'mail,calendar,meet',
    workspace: undefined,
    workspacePath: 'personal',
  },
  {
    mounts: 'mail,calendar,meet',
    workspace: { id: 'team-workspace', name: 'Team', personal: false },
    workspacePath: 'team-workspace',
  },
])(
  'opens apex destinations for $workspacePath with mounts "$mounts"',
  ({ mounts, workspace, workspacePath }) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', mounts);
    renderAppsLauncherDialog({ workspace });

    for (const [name, path] of [
      ['Workspace Platform', `/${workspacePath}?source=sidebar-apps`],
      ['Meet', '/meet/personal/meetings'],
      ['Mail', `/mail/${workspacePath}/inbox?source=sidebar-apps`],
      ['Calendar', `/calendar/${workspacePath}?source=sidebar-apps`],
      ['Shortener', `/${workspacePath}/link-shortener?source=sidebar-apps`],
    ]) {
      const option = screen.getByRole('option', { name });
      expect(option.getAttribute('href')).toBe(`https://tuturuuu.com${path}`);
      expect(option.hasAttribute('data-router-link')).toBe(false);
    }
    expect(
      screen
        .getByRole('option', { name: 'Finance' })
        .hasAttribute('data-router-link')
    ).toBe(true);
  }
);

it('uses native apex document links for mounted office, wiki, tasks, and finance apps', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv(
    'NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS',
    'docs-app,slides,sheets,wiki,tasks,finance'
  );
  renderAppsLauncherDialog({
    workspace: { id: 'team-workspace', name: 'Team', personal: false },
  });

  for (const [name, path] of [
    ['Documents', '/docs/team-workspace'],
    ['Slides', '/slides/team-workspace'],
    ['Sheets', '/sheets/team-workspace'],
    ['Tuturuuu Wiki', '/wiki/team-workspace?source=sidebar-apps'],
    ['Tasks', '/tasks/team-workspace/tasks?source=sidebar-apps'],
    ['Finance', '/finance/team-workspace?source=sidebar-apps'],
  ]) {
    const option = screen.getByRole('option', { name });
    expect(option.getAttribute('href')).toBe(`https://tuturuuu.com${path}`);
    expect(option.hasAttribute('data-router-link')).toBe(false);
  }
});

it.each([
  ['00000000-0000-0000-0000-000000000000', false, 'internal'],
  ['personal-id', true, 'personal'],
] as const)(
  'opens Office at the canonical workspace slug %s',
  (id, personal, slug) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv(
      'NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS',
      'docs-app,slides,sheets'
    );
    renderAppsLauncherDialog({ workspace: { id, name: 'Office', personal } });
    for (const [name, app] of [
      ['Documents', 'docs'],
      ['Slides', 'slides'],
      ['Sheets', 'sheets'],
    ]) {
      expect(screen.getByRole('option', { name }).getAttribute('href')).toBe(
        `https://tuturuuu.com/${app}/${slug}`
      );
    }
  }
);

it('falls back to legacy web workspace paths for unmounted office and wiki apps', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
  renderAppsLauncherDialog({
    workspace: { id: 'team-workspace', name: 'Team', personal: false },
  });

  for (const [name, path] of [
    ['Documents', '/team-workspace/documents?source=sidebar-apps'],
    ['Slides', '/team-workspace/office/slides?source=sidebar-apps'],
    ['Sheets', '/team-workspace/office/sheets?source=sidebar-apps'],
    ['Tuturuuu Wiki', '/team-workspace/wiki?source=sidebar-apps'],
  ]) {
    const option = screen.getByRole('option', { name });
    expect(option.getAttribute('href')).toBe(`https://tuturuuu.com${path}`);
  }
});

it('registers the public Tools prefetch by default when the launcher opens', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tools,apps,mail,meet');

  renderAppsLauncherDialog();

  expect(
    document.head
      .querySelector('script[data-slot="apps-launcher-prefetch"]')
      ?.getAttribute('type')
  ).toBe('speculationrules');
});

it('registers only current-tab public Tools document prefetch while open', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tools,apps,mail,meet');
  const readRules = () =>
    document.head.querySelector('script[data-slot="apps-launcher-prefetch"]');

  // Start from an explicit new-tab choice so switching to this tab is visible.
  document.cookie = `${APP_OPEN_MODE_PREFERENCE_KEY}=new-tab; path=/`;
  renderAppsLauncherDialog();
  await waitFor(() => expect(readRules()).toBeNull());

  fireEvent.click(screen.getByRole('button', { name: 'Open options' }));
  fireEvent.click(await screen.findByRole('radio', { name: 'This tab' }));
  const script = readRules();
  expect(script?.getAttribute('type')).toBe('speculationrules');
  const rules = JSON.parse(script?.textContent ?? '{}');
  const selector =
    'a[data-app-slug="tools"][role="option"][href="https://tuturuuu.com/tools?source=sidebar-apps"]:not([target])';
  expect(rules).toEqual({
    prefetch: [
      {
        source: 'document',
        where: { selector_matches: selector },
        eagerness: 'moderate',
      },
    ],
  });
  expect([...document.querySelectorAll(selector)]).toEqual([
    screen.getByRole('option', { name: 'Tools' }),
  ]);
  expect(
    screen
      .getByRole('option', { name: 'Tools' })
      .hasAttribute('data-router-link')
  ).toBe(false);

  const choose = async (name: 'New tab' | 'This tab') => {
    if (!screen.queryByRole('radio', { name }))
      fireEvent.click(screen.getByRole('button', { name: 'Open options' }));
    fireEvent.click(await screen.findByRole('radio', { name }));
  };
  await choose('New tab');
  expect(readRules()).toBeNull();
  await choose('This tab');
  expect(readRules()).not.toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(readRules()).toBeNull();
});
