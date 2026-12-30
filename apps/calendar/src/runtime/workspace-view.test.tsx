// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { through } = vi.hoisted(() => ({
  through: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock('@tuturuuu/internal-api/calendar', async (load) => ({
  ...(await load<typeof import('@tuturuuu/internal-api/calendar')>()),
  listWorkspaceCalendars: async () => ({ calendars: [] }),
}));
vi.mock('@tuturuuu/satellite/use-deferred-user', () => ({
  useDeferredUser: () => ({ account: null, pending: false }),
}));
vi.mock('@tuturuuu/supabase/next/realtime-log-provider', () => ({
  RealtimeLogProvider: through,
}));
vi.mock(
  '@tuturuuu/tasks-ui/tu-do/providers/workspace-presence-provider',
  () => ({ WorkspacePresenceProvider: through })
);
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../app/[locale]/(dashboard)/[wsId]/structure', () => ({
  Structure: through,
}));
vi.mock('../app/[locale]/user-nav-client', () => ({ default: () => null }));
vi.mock('../components/calendar-navigation-provider', () => ({
  CalendarNavigationProvider: through,
}));
vi.mock('../components/settings/settings-dialog-host', () => ({
  SettingsDialogHost: () => null,
}));
vi.mock('../context/sidebar-context', () => ({ SidebarProvider: through }));
vi.mock('./notification-popover', () => ({ default: () => null }));

import { useCalendarSync } from '@tuturuuu/ui/hooks/use-calendar-sync';
import type { CalendarWorkspaceModel } from './workspace-model.server';
import { WorkspaceView } from './workspace-view';

function CalendarsThatAreOn() {
  const { calendarConnections, updateCalendarConnection } = useCalendarSync();
  return (
    <>
      <output>
        {calendarConnections
          .filter((connection) => connection.is_enabled)
          .map((connection) => connection.calendar_name)
          .join(', ')}
      </output>
      <button
        onClick={() => updateCalendarConnection('connection-1', false)}
        type="button"
      >
        switch off
      </button>
    </>
  );
}

const queryClient = new QueryClient();

function page(wsId: string, calendars: string[]) {
  const model = {
    calendarConnections: calendars.map((calendar_name, index) => ({
      id: `connection-${index + 1}`,
      ws_id: wsId,
      calendar_id: `${calendar_name}@example.com`,
      calendar_name,
      color: null,
      is_enabled: true,
    })),
    user: { id: 'user-1' },
    workspace: { id: wsId, personal: false },
  } as unknown as CalendarWorkspaceModel;
  return (
    <QueryClientProvider client={queryClient}>
      <WorkspaceView locale="en" model={model}>
        <CalendarsThatAreOn />
      </WorkspaceView>
    </QueryClientProvider>
  );
}

const on = () => screen.getByRole('status').textContent;

afterEach(() => cleanup());

describe('connected calendars of the page', () => {
  it('are those of the workspace a person goes to', () => {
    const view = render(page('workspace-1', ['Family']));
    expect(on()).toBe('Family');
    view.rerender(page('workspace-2', ['Work', 'Holidays']));
    expect(on()).toBe('Work, Holidays');
    view.rerender(page('workspace-3', []));
    expect(on()).toBe('');
  });

  it('keep a change while the person stays in the workspace', () => {
    const view = render(page('workspace-1', ['Family', 'Work']));
    fireEvent.click(screen.getByRole('button', { name: 'switch off' }));
    view.rerender(page('workspace-1', ['Family', 'Work']));
    expect(on()).toBe('Work');
  });
});
