// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { EasyLink } from '@/lib/easy-links';
import { LinkControls } from './link-controls';

const request = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/client', () => ({
  getInternalApiClient: () => ({ fetch: request }),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { name?: string }) =>
    values?.name ?? key,
}));

const link: EasyLink = {
  partner: 'easy-test',
  allowed_ws_id: '11111111-1111-1111-1111-111111111111',
  allowed_ws_name: 'Sample school',
  ws_id: null,
  enabled: false,
  push_enabled: false,
  has_dependents: false,
  version: '00000000-0000-0000-0000-000000000000',
};

beforeEach(() => {
  request.mockReset();
});

it('locks a named selection until reload on conflict', async () => {
  request.mockResolvedValue({ status: 409 });
  render(<LinkControls link={link} />);
  const save = screen.getByRole('button', { name: 'save_for' });
  expect(save).toBeDisabled();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sample school' }));
  fireEvent.click(save);
  expect(save).toBeDisabled();
  expect(await screen.findByRole('alert')).toHaveTextContent('conflict');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0]?.[0]).toBe('/api/v1/infrastructure/easy');
  expect(JSON.parse(request.mock.calls[0]?.[1].body)).toEqual({
    action: 'bind',
    partner: link.partner,
    ws_id: link.allowed_ws_id,
    version: link.version,
  });
});

it.each([
  ['enable', false],
  ['disable', true],
] as const)('saves staging %s', async (action, enabled) => {
  request.mockRejectedValue(new Error('connection lost'));
  const row = { ...link, ws_id: link.allowed_ws_id, enabled };
  render(<LinkControls link={row} />);
  fireEvent.click(screen.getByRole('checkbox', { name: action }));
  fireEvent.click(screen.getByRole('button', { name: 'save_for' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('unknown');
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(request.mock.calls[0]?.[1].body).action).toBe(action);
});

it('blocks production enable, unavailable targets and dependent moves', () => {
  const production = { ...link, partner: 'easy' as const };
  const { rerender } = render(
    <LinkControls link={{ ...production, ws_id: link.allowed_ws_id }} />
  );
  expect(screen.getByText('locked')).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  const unavailable = { ...link, allowed_ws_id: null, allowed_ws_name: null };
  rerender(<LinkControls link={unavailable} />);
  expect(screen.getByText('unavailable')).toBeVisible();
  rerender(<LinkControls link={{ ...link, has_dependents: true }} />);
  expect(screen.getByText('dependent')).toBeVisible();
  const active = { ...unavailable, ws_id: link.allowed_ws_id, enabled: true };
  rerender(<LinkControls link={active} />);
  expect(screen.getByRole('checkbox', { name: 'disable' })).toBeEnabled();
});
