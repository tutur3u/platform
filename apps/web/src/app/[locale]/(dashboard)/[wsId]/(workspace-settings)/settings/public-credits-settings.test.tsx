/** @vitest-environment jsdom */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublicCreditsSettings from './public-credits-settings';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  refresh: vi.fn(),
  save: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/external-project-credits', () => ({
  setWorkspacePublicCredits: mocks.save,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.error, success: mocks.success },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

const address = 'https://example.com/credits';

function show(initialEnabled: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PublicCreditsSettings
        address={address}
        initialEnabled={initialEnabled}
        project="site-main"
        wsId="ws-id"
      />
    </QueryClientProvider>
  );
  return screen.getByRole('switch');
}

describe('Published credits switch', () => {
  beforeEach(() => vi.clearAllMocks());

  it('names what becomes public and where, and saves nothing by itself', () => {
    const control = show(false);
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(address)).toBeTruthy();
    expect(
      screen.getByText('ws-settings.public_credits.description')
    ).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it.each([
    [false, true, 'turned_on'],
    [true, false, 'turned_off'],
  ])('goes from %s to %s in one click', async (before, after, message) => {
    mocks.save.mockResolvedValue(undefined);
    const control = show(before);
    fireEvent.click(control);
    await waitFor(() =>
      expect(control.getAttribute('aria-checked')).toBe(String(after))
    );
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('ws-id', {
      enabled: after,
      expectedProject: 'site-main',
    });
    expect(mocks.success).toHaveBeenCalledExactlyOnceWith(
      `ws-settings.public_credits.${message}`
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('cannot be used again while a change is being saved', async () => {
    let finish = () => {};
    mocks.save.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const control = show(false);
    fireEvent.click(control);
    await waitFor(() => expect(control).toHaveProperty('disabled', true));
    fireEvent.click(control);
    finish();
    await waitFor(() => expect(control).toHaveProperty('disabled', false));
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('keeps the saved state when the change is refused', async () => {
    mocks.save.mockRejectedValue(new Error('403'));
    const control = show(false);
    fireEvent.click(control);
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
        'ws-settings.public_credits.save_error'
      )
    );
    expect(control.getAttribute('aria-checked')).toBe('false');
    expect(mocks.success).not.toHaveBeenCalled();
  });
});
