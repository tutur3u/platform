// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { toast } from '@tuturuuu/ui/sonner';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vi_ from '../../../messages/vi.json';
import { ParleyToaster } from './parley-toaster';

vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'light' }) }));

afterEach(() => {
  toast.dismiss();
  cleanup();
});

it.each([
  { locale: 'en', labels: en.meet.toaster },
  { locale: 'vi', labels: vi_.meet.toaster },
])(
  'names the close button and the region in $locale',
  async ({ locale, labels }) => {
    render(<ParleyToaster locale={locale} />);
    act(() => {
      toast('Session saved');
    });
    await screen.findByText('Session saved');
    expect(screen.getByRole('button', { name: labels.close })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close toast' })).toBeNull();
    // Sonner appends the hotkey hint to the region name.
    expect(
      screen.getByRole('region', { name: new RegExp(`^${labels.region}`) })
    ).toBeTruthy();
  }
);
