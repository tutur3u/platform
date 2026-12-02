// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { PlanUserRow } from './plan-user-row';

const messages = {
  'meet-together-plan-details': {
    guest: 'Guest',
    remove_user: 'Remove user',
    timeblocks: 'Timeblocks',
  },
};

function show(canRemove: boolean) {
  const handlers = { onToggle: vi.fn(), onRemove: vi.fn() };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ul>
        <PlanUserRow
          user={{
            id: 'g',
            display_name: 'Binh',
            is_guest: true,
            timeblock_count: 2,
          }}
          selected={false}
          previewed={false}
          removing={false}
          canRemove={canRemove}
          onPreview={vi.fn()}
          onPreviewEnd={vi.fn()}
          {...handlers}
        />
      </ul>
    </NextIntlClientProvider>
  );
  return handlers;
}

afterEach(cleanup);

it('removes a participant without also toggling the grid filter', () => {
  const { onToggle, onRemove } = show(true);
  const remove = screen.getByRole('button', { name: 'Remove user: Binh' });

  expect(remove.closest('button[aria-pressed]')).toBeNull();
  fireEvent.click(remove);
  expect(onRemove).toHaveBeenCalledOnce();
  expect(onToggle).not.toHaveBeenCalled();
});

it('offers removal only when the viewer may remove', () => {
  const { onToggle } = show(false);

  expect(screen.queryByRole('button', { name: /^Remove user: / })).toBeNull();
  fireEvent.click(screen.getByRole('button', { pressed: false }));
  expect(onToggle).toHaveBeenCalledOnce();
});
