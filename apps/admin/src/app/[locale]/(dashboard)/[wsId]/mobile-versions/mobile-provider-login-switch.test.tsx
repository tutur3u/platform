// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MobileProviderLoginSwitch } from './mobile-provider-login-switch';

const api = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));

vi.mock('@tuturuuu/internal-api/infrastructure/mobile', () => ({
  getMobileProviderLogin: api.read,
  updateMobileProviderLogin: (enabled: boolean) => api.save(enabled),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

const state = (enabled: boolean) => ({
  checkedAt: '2027-01-01T04:42:00.000Z',
  enabled,
});

async function open() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MobileProviderLoginSwitch />
    </QueryClientProvider>
  );
  return screen.findByRole('switch', { name: 'label' });
}

describe('MobileProviderLoginSwitch', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('asks before turning on and shows the saved value', async () => {
    api.read.mockResolvedValue(state(false));
    api.save.mockResolvedValue(state(true));

    fireEvent.click(await open());
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'confirm' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('on')
    );
    expect(api.save).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it('keeps it off when the question is cancelled', async () => {
    api.read.mockResolvedValue(state(false));

    fireEvent.click(await open());
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));

    expect(api.save).not.toHaveBeenCalled();
    expect(await screen.findByRole('switch')).not.toBeChecked();
  });

  it('turns off without asking', async () => {
    api.read.mockResolvedValue(state(true));
    api.save.mockResolvedValue(state(false));

    fireEvent.click(await open());

    await waitFor(() => expect(screen.getByRole('switch')).not.toBeChecked());
    expect(api.save).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('keeps the earlier value and reads again after a failed save', async () => {
    api.read.mockResolvedValue(state(true));
    api.save.mockRejectedValue(new Error('no connection'));

    fireEvent.click(await open());

    expect(await screen.findByText('save_error')).toBeVisible();
    await waitFor(() => expect(api.read).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('switch')).toBeChecked();
  });

  it('offers another try when the value cannot be read', async () => {
    api.read.mockRejectedValueOnce(new Error('no connection'));
    api.read.mockResolvedValue(state(false));

    const opened = open();
    fireEvent.click(await screen.findByRole('button', { name: 'retry' }));

    expect(await opened).not.toBeChecked();
  });
});
