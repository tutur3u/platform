/** @vitest-environment jsdom */
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PostDeliveryWindow } from './post-delivery-window';

const deliveries = vi.hoisted(() => ({ data: [] as unknown[] }));
vi.mock('@tanstack/react-query', () => ({
  useMutationState: () => deliveries.data,
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values: { seconds: number }) =>
    `${key} ${values.seconds}`,
}));

afterEach(() => vi.useRealTimers());

it('updates the delivery window each second and clears it at reset', () => {
  vi.useFakeTimers();
  deliveries.data = [
    { resetsAt: Date.now() + 2000, rateWindow: 'workspace_minute' },
  ];

  render(<PostDeliveryWindow wsId="workspace" />);
  expect(screen.getByText('force_send_queued_workspace 2')).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByText('force_send_queued_workspace 1')).toBeInTheDocument();
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(
    screen.queryByText('force_send_queued_workspace 1')
  ).not.toBeInTheDocument();
});
