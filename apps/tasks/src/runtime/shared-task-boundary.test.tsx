import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vietnamese from '../../messages/vi.json';
import { SharedTaskBoundary } from './shared-task-boundary';

vi.mock('@tuturuuu/start-bridge/start/base-path', () => ({
  withAppBase: (path: string) => `/tasks${path}`,
}));

function Broken(): never {
  throw new Error('page failed');
}

const show = (locale: 'en' | 'vi', isWorkspaceMember: boolean) =>
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'vi' ? vietnamese : en}
    >
      <SharedTaskBoundary
        response={{
          board: { id: 'board', name: 'Board' },
          isWorkspaceMember,
          workspace: { id: 'workspace', name: 'Workspace' },
        }}
      >
        <Broken />
      </SharedTaskBoundary>
    </NextIntlClientProvider>
  );

describe('SharedTaskBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([
    ['en', en],
    ['vi', vietnamese],
  ] as const)('tells a member in %s and links the board', (locale, bundle) => {
    const text = bundle.common.task_sharing;
    show(locale, true);
    expect(screen.getByText(text.open_failed)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: text.open_board }).getAttribute('href')
    ).toBe('/tasks/workspace/boards/board');
  });

  it('offers no board to someone outside the workspace', () => {
    show('en', false);
    expect(
      screen.getByText(en.common.task_sharing.open_failed_hint)
    ).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
