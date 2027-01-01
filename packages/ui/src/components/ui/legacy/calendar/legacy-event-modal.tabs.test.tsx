// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calendar = vi.hoisted(() => ({
  activeEvent: {} as { id?: string },
  sources: undefined as unknown,
}));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: calendar.sources }),
}));
vi.mock('@tuturuuu/ai/calendar/events', () => ({ calendarEventsSchema: {} }));
vi.mock('@tuturuuu/ai/object/core', () => ({
  useObject: () => ({ isLoading: false, submit: vi.fn() }),
}));
vi.mock('@tuturuuu/ui/hooks/use-calendar', () => ({
  useCalendar: () => ({
    activeEvent: {
      end_at: '2026-12-31T10:00:00Z',
      start_at: '2026-12-31T09:00:00Z',
      title: '',
      ws_id: 'ws-1',
      ...calendar.activeEvent,
    },
    closeModal: vi.fn(),
    defaultNewEventTab: 'manual',
    getEvents: () => [],
    isModalOpen: true,
  }),
}));
vi.mock('@tuturuuu/ui/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('./event-dialog/event-ai-entry', () => ({
  EventAiEntry: () => <p>AI entry</p>,
}));
vi.mock('./event-dialog/event-ai-form', () => ({
  useEventAiForm: () => ({ reset: vi.fn(), setValue: vi.fn() }),
}));
vi.mock('./event-dialog/event-ai-preview', () => ({
  EventAiPreview: () => <p>AI preview</p>,
}));
vi.mock('./event-dialog/event-quick-entry', () => ({
  EventQuickEntry: (props: {
    defaultUnavailable?: boolean;
    onSourceChange: (id: string) => void;
  }) => (
    <>
      <p>Event form</p>
      {props.defaultUnavailable && <p>Default unavailable</p>}
      <button type="button" onClick={() => props.onSourceChange('other')}>
        Choose another
      </button>
    </>
  ),
}));
vi.mock('./event-dialog/event-when-section', () => ({
  EventWhenSection: () => null,
}));
vi.mock('./event-dialog/use-event-prompt-capture', () => ({
  useEventPromptCapture: () => ({}),
}));
vi.mock('./native-guests/use-pending-guest-invites', () => ({
  usePendingGuestInvites: () => ({ setAddMeet: vi.fn(), setGuests: vi.fn() }),
}));
vi.mock('./settings/settings-context', () => ({
  useCalendarSettings: () => ({ settings: undefined }),
}));
vi.mock('./use-calendar-draft-save', () => ({
  useCalendarDraftSave: () => ({ recoveryNotice: null }),
}));

import { LegacyEventModal } from './legacy-event-modal';

describe('the event window without its AI tab', () => {
  beforeEach(() => {
    // Radix measures its content; jsdom has no ResizeObserver.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  it.each([
    ['a new event', 'new'],
    ['an existing event', 'event-1'],
  ])('opens %s in the form and offers no other tab', (_label, id) => {
    calendar.activeEvent = { id };
    render(<LegacyEventModal />);

    expect(screen.getByText('Event form')).toBeVisible();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('AI entry')).toBeNull();
  });

  describe('when the default calendar can no longer be used', () => {
    const own = { id: 'own', provider: 'tuturuuu', workspaceCalendarId: 'own' };
    const other = { ...own, id: 'other', workspaceCalendarId: 'other' };
    const sources = { defaultSource: own, options: [own, other] };

    afterEach(() => {
      cleanup();
      calendar.sources = undefined;
    });

    it('says so for a new event until another calendar is chosen', () => {
      calendar.activeEvent = { id: 'new' };
      calendar.sources = { ...sources, defaultUnavailable: true };
      render(<LegacyEventModal />);
      expect(screen.getByText('Default unavailable')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Choose another' }));
      expect(screen.queryByText('Default unavailable')).toBeNull();
    });

    it.each([
      ['an existing event', 'event-1', true],
      ['a default that works', 'new', undefined],
    ])('stays quiet for %s', (_label, id, defaultUnavailable) => {
      calendar.activeEvent = { id };
      calendar.sources = { ...sources, defaultUnavailable };
      render(<LegacyEventModal />);
      expect(screen.queryByText('Default unavailable')).toBeNull();
    });
  });
});
