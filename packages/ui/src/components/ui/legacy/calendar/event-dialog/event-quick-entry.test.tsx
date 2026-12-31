// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CalendarEventCreationDraft } from '../../../../../hooks/calendar-event-create-payload';
import { EventQuickEntry } from './event-quick-entry';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('../provider-color-picker', () => ({
  ProviderColorPicker: ({ compact }: { compact?: boolean }) => (
    <button type="button">{compact ? 'compact color' : 'color row'}</button>
  ),
}));
vi.mock('../calendar-event-guests', () => ({
  CalendarEventParticipants: () => null,
}));

function renderEntry(
  overrides: Partial<ComponentProps<typeof EventQuickEntry>> = {},
  draft: CalendarEventCreationDraft = {
    title: 'Design review',
    location: '',
    description: '',
    color: 'BLUE',
  }
) {
  const props = {
    event: draft,
    setEvent: vi.fn(),
    isEditing: false,
    when: <div>When fields</div>,
    sourceOptions: [],
    onSourceChange: vi.fn(),
    isSaving: false,
    isDeleting: false,
    dateError: null,
    overlappingEvents: [],
    showOverlapWarning: false,
    onSave: vi.fn(),
    onCancel: vi.fn(),
    onDelete: vi.fn(),
    onToggleLock: vi.fn(),
    ...overrides,
  } satisfies ComponentProps<typeof EventQuickEntry>;
  render(<EventQuickEntry {...props} />);
  return props;
}

describe('EventQuickEntry', () => {
  it('saves on Enter in the title and location, never mid-composition', () => {
    const props = renderEntry();
    const title = screen.getByRole('textbox', { name: 'title_label' });
    const location = screen.getByRole('textbox', { name: 'location_label' });

    fireEvent.keyDown(title, { key: 'Enter', isComposing: true });
    expect(props.onSave).not.toHaveBeenCalled();

    fireEvent.keyDown(title, { key: 'Enter' });
    fireEvent.keyDown(location, { key: 'Enter' });
    expect(props.onSave).toHaveBeenCalledTimes(2);
  });

  it('keeps Enter as a new line in the description', () => {
    const props = renderEntry();
    fireEvent.keyDown(
      screen.getByRole('textbox', { name: 'description_label' }),
      { key: 'Enter' }
    );
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it('says when the default calendar is gone and another stands in', () => {
    const own = {
      id: 'tuturuuu:own',
      provider: 'tuturuuu',
      workspaceCalendarId: 'own',
      label: 'Own',
      color: null,
      writable: true,
    } as const;
    const sources = { sourceOptions: [own], selectedSource: own };
    renderEntry(sources);
    expect(screen.queryByText('default_calendar_unavailable')).toBeNull();
    cleanup();

    renderEntry({ ...sources, defaultUnavailable: true });
    expect(screen.getByText('default_calendar_unavailable')).toHaveAttribute(
      'role',
      'status'
    );
  });
});
