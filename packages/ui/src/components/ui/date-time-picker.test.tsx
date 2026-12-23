import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DateTimePicker } from './date-time-picker';
import { DATE_TIME_PICKER_LAYOUT_CLASS_NAMES } from './date-time-picker-layout';

describe('DateTimePicker responsive layout', () => {
  it('switches calendar and time controls from the picker container width', () => {
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.container).toContain(
      '@container'
    );
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.layout).toContain(
      '@[34rem]:flex-row'
    );
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.time).toContain(
      '@[34rem]:border-l'
    );
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.layout).not.toContain('sm:');
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.time).not.toContain('sm:');
  });

  it('contains narrow calendars instead of letting them escape the dialog', () => {
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.calendar).toContain('min-w-0');
    expect(DATE_TIME_PICKER_LAYOUT_CLASS_NAMES.calendar).toContain(
      'overflow-x-auto'
    );
  });
});

describe('DateTimePicker width', () => {
  function openPopover(showTimeSelect: boolean) {
    render(
      <DateTimePicker
        date={new Date(2026, 11, 26, 18, 0)}
        setDate={vi.fn()}
        showTimeSelect={showTimeSelect}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /^Selected/ }));
    return screen.getByLabelText('Date and time selector').classList;
  }

  // The content is a size container: in a `w-auto` popover it is 0 px wide.
  it('gives the popover its own width, with room for the time beside the calendar', () => {
    const classes = openPopover(true);

    expect(classes).not.toContain('w-auto');
    expect(classes).toContain('w-88');
    expect(classes).toContain('sm:w-xl');
    expect(classes).toContain('max-w-[calc(100vw-1rem)]');
  });

  it('keeps a date-only popover narrow', () => {
    const classes = openPopover(false);

    expect(classes).not.toContain('w-auto');
    expect(classes).toContain('w-88');
    expect(classes).not.toContain('sm:w-xl');
  });

  it('scrolls the popover when the screen is too low for it', () => {
    expect(openPopover(true)).toContain('overflow-y-auto');
  });

  it('fills its parent when it is shown inline', () => {
    const { container } = render(
      <DateTimePicker date={undefined} inline setDate={vi.fn()} />
    );

    expect(container.firstElementChild).toHaveClass('w-full');
  });
});
