// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { offersJoinQrPin } from '../hooks/use-stage-join-qr';
import { buildJoinUrl } from '../lib/room-code';
import { JoinQrDialog } from './join-qr-dialog';

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <svg data-testid="qr" data-value={value} />
  ),
}));

const meetingId = '00000000-0000-4000-8000-000000000001';
const copy = en.meet.call.join_qr;
const base: MeetRoomSettings = { shareNotes: false };

function show(
  props: Partial<Parameters<typeof JoinQrDialog>[0]> = {},
  locale: 'en' | 'vi' = 'en'
) {
  const onOpenChange = vi.fn();
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'vi' ? viMessages : en}
    >
      <JoinQrDialog
        open
        onOpenChange={onOpenChange}
        meetingId={meetingId}
        settings={base}
        {...props}
      />
    </NextIntlClientProvider>
  );
  return { onOpenChange };
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('JoinQrDialog', () => {
  it('shows anyone the link the Share dialog gives, and nothing to change', () => {
    show();
    expect(screen.getByRole('dialog', { name: copy.title })).toBeTruthy();
    const url = buildJoinUrl(window.location.origin, meetingId);
    expect(screen.getByTestId('qr').dataset.value).toBe(url);
    expect(screen.getByText(/^localhost(:\d+)?\/r\//)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.pin })).toBeNull();
  });

  it('speaks Vietnamese', () => {
    show({}, 'vi');
    expect(
      screen.getByRole('dialog', { name: viMessages.meet.call.join_qr.title })
    ).toBeTruthy();
  });

  it('renders nothing while closed', () => {
    show({ open: false });
    expect(screen.queryByTestId('qr')).toBeNull();
  });

  it('lets a manager pin it for everyone, then closes', () => {
    const onSettings = vi.fn();
    const { onOpenChange } = show({ onSettings });
    fireEvent.click(screen.getByRole('button', { name: copy.pin }));
    expect(onSettings).toHaveBeenCalledExactlyOnceWith({
      joinQrPinned: true,
      joinQrHidden: false,
      joinQrPlacement: 'bottom-right',
      joinQrAutoHide: null,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('lets a manager unpin it', () => {
    const onSettings = vi.fn();
    show({ onSettings, settings: { ...base, joinQrPinned: true } });
    fireEvent.click(screen.getByRole('button', { name: copy.unpin }));
    expect(onSettings).toHaveBeenCalledExactlyOnceWith({ joinQrPinned: false });
  });
});

it('offers pinning only to managers in a room that keeps the pin', () => {
  const host = { role: 'host' as const };
  const cohost = { role: 'speaker' as const, canManageParticipants: true };
  const other = { role: 'speaker' as const, canManageParticipants: false };
  const settingsFeatures = ['joinQr', 'joinQrPin'] as const;
  const keeps = { settingsFeatures: [...settingsFeatures] };
  expect(offersJoinQrPin({ ...host, ...keeps })).toBe(true);
  expect(offersJoinQrPin({ ...cohost, ...keeps })).toBe(true);
  expect(offersJoinQrPin({ ...other, ...keeps })).toBe(false);
  // An older realtime Worker would drop the pin.
  expect(offersJoinQrPin({ ...host, settingsFeatures: ['joinQr'] })).toBe(
    false
  );
  expect(offersJoinQrPin(host)).toBe(false);
});
