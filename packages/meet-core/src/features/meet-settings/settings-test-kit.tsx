import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { Dialog } from '@tuturuuu/ui/dialog';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import type { MeetRoomController } from '../call/lib/room-controller';
import { MeetSettingsDialog } from './meet-settings-dialog';
import type { MeetSettingsSurface } from './surface';

export const copy = messages.meet.settings;
export const MEETING = '11111111-1111-4111-8111-111111111111';

/** The browser features the settings shell asks for and jsdom lacks. */
export function stubBrowser() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
}

export function Providers({
  children,
  search,
}: {
  children: ReactNode;
  search?: string;
}) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <NuqsTestingAdapter hasMemory searchParams={search}>
          {children}
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

export function openSettings(
  surface: MeetSettingsSurface,
  defaultTab?: string
) {
  return render(
    <Dialog open>
      <MeetSettingsDialog surface={surface} defaultTab={defaultTab} />
    </Dialog>,
    { wrapper: Providers }
  );
}

type Role = 'host' | 'cohost' | 'participant';

/** A connected room as one role sees it. */
export function liveRoom(role: Role, settings: Partial<MeetRoomSettings> = {}) {
  const updateSettings = vi.fn(async () => null as Error | null);
  const room = {
    updateSettings,
    clearChat: vi.fn(async () => undefined),
    getSelectedDevices: () => ({ audio: '', video: '' }),
    state: {
      role: role === 'host' ? 'host' : 'speaker',
      classRole: role,
      canManageParticipants: role !== 'participant',
      classViewersAvailable: true,
      maxParticipants: 100,
      eventHost: true,
      selfUserId: 'me',
      participants: { me: { userId: 'me' } },
      settings: { shareNotes: false, ...settings },
      settingsFeatures: [
        'assistantLanguage',
        'chatHistory',
        'joinQrPin',
        'liveActivities',
        'miraProactiveOptions',
      ],
    },
  } as unknown as MeetRoomController;
  return { room, updateSettings };
}

export const control = (name: string, role = 'switch') =>
  screen.getByRole(role, { name });
export const isDisabled = (element: HTMLElement) =>
  element.hasAttribute('disabled') ||
  element.getAttribute('aria-disabled') === 'true' ||
  element.hasAttribute('data-disabled');
/** What assistive technology reads as a control's description. */
export const described = (element: HTMLElement) =>
  (element.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
