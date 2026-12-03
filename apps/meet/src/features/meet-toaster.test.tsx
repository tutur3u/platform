// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { toast } from '@tuturuuu/ui/sonner';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vi_ from '../../messages/vi.json';
import { LocalizedMeetToaster, MeetToaster } from './meet-toaster';

vi.mock('next-themes', () => ({ useTheme: () => ({ theme: 'light' }) }));

afterEach(() => {
  toast.dismiss();
  cleanup();
});

describe('MeetToaster', () => {
  it('stacks toasts above the call control bar and the app dock', async () => {
    render(<MeetToaster labels={en.meet.toaster} />);
    act(() => {
      toast('New message');
    });
    await screen.findByText('New message');
    const toaster = document.querySelector<HTMLElement>(
      '[data-sonner-toaster]'
    );
    expect(toaster).not.toBeNull();
    const bottom = (name: string) => toaster?.style.getPropertyValue(name);
    // A 44px control row plus its padding and the home indicator inset.
    expect(bottom('--mobile-offset-bottom')).toBe(
      'calc(5.5rem + env(safe-area-inset-bottom, 0px))'
    );
    expect(bottom('--offset-bottom')).toBe(
      'calc(5rem + env(safe-area-inset-bottom, 0px))'
    );
  });

  it('names the close button and the region in Vietnamese', async () => {
    render(
      <NextIntlClientProvider locale="vi" messages={vi_}>
        <LocalizedMeetToaster />
      </NextIntlClientProvider>
    );
    act(() => {
      toast('Tin nhắn mới');
    });
    await screen.findByText('Tin nhắn mới');
    expect(
      screen.getByRole('button', { name: vi_.meet.toaster.close })
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close toast' })).toBeNull();
    expect(screen.getByRole('region', { name: /^Thông báo/ })).toBeTruthy();
  });
});
