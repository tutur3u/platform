// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PaintActions } from './availability-toolbars';
import StickyBottomIndicator from './sticky-bottom-indicator';

const state = vi.hoisted(() => ({
  handleSave: vi.fn(),
  isDirty: true,
  isSaving: false,
  saveFailed: false,
}));
vi.mock('@tuturuuu/ui/hooks/time-blocking-provider', () => ({
  useTimeBlocking: () => state,
}));
vi.mock('next-intl', () => ({
  useTranslations: (namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key,
}));

const ERROR = 'meet-together-plan-details.cant_update_plan_right_now';

afterEach(() => {
  cleanup();
  state.saveFailed = false;
  vi.clearAllMocks();
});

it('shows a failed save in the bottom bar and offers to save again', () => {
  const { rerender } = render(<StickyBottomIndicator />);
  expect(screen.getByText('common.unsaved-changes')).toBeTruthy();
  expect(screen.queryByText(ERROR)).toBeNull();

  state.saveFailed = true;
  rerender(<StickyBottomIndicator />);
  expect(screen.getByRole('alert').textContent).toBe(ERROR);
  expect(screen.queryByText('common.unsaved-changes')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  expect(state.handleSave).toHaveBeenCalledTimes(1);
});

it('shows a failed save beside the save controls', () => {
  const { rerender } = render(<PaintActions />);
  expect(screen.queryByText(ERROR)).toBeNull();

  state.saveFailed = true;
  rerender(<PaintActions />);
  expect(screen.getByText(ERROR)).toBeTruthy();
});
