// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { MeetRoomController } from '../lib/room-controller';
import { useRoomNavigation } from './use-room-navigation';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

afterEach(cleanup);

const self = 'self-user';
const other = 'other-user';

function fakeRoom(rights: {
  role: 'host' | 'speaker' | 'viewer';
  classRole?: 'host' | 'cohost' | 'participant';
  canManageParticipants?: boolean;
}) {
  const person = (userId: string) => ({ userId, displayName: userId });
  return {
    state: {
      ...rights,
      classRole: rights.classRole ?? 'participant',
      selfUserId: self,
      participants: { [self]: person(self), [other]: person(other) },
      navigation: [],
      settings: { shareNotes: false },
    },
    requestNavigation: vi.fn(),
    closeActivityForEveryone: vi.fn(async () => undefined),
    updateSettings: vi.fn(async () => undefined),
  } as unknown as MeetRoomController & {
    requestNavigation: ReturnType<typeof vi.fn>;
    closeActivityForEveryone: ReturnType<typeof vi.fn>;
  };
}

function render(room: MeetRoomController) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
  return renderHook(
    () =>
      useRoomNavigation({
        room,
        surface: { programming: false, document: false, drawer: null },
        apply: () => undefined,
        access: { browse: true, account: true, tools: true },
      }),
    { wrapper }
  );
}

describe('Follow & Summon on the client follow the room activity lead', () => {
  const leads = {
    host: { role: 'host' as const, classRole: 'host' as const },
    'granted co-host': {
      role: 'speaker' as const,
      classRole: 'cohost' as const,
    },
    'participant manager': {
      role: 'speaker' as const,
      canManageParticipants: true,
    },
  };
  for (const [name, rights] of Object.entries(leads))
    it(`allows the ${name} to summon, lead and close an activity`, async () => {
      const room = fakeRoom(rights);
      const { result } = render(room);
      expect(result.current.allowed).toBe(true);
      expect(result.current.setAutoAccept).toBeDefined();
      act(() => result.current.summon([other]));
      expect(room.requestNavigation).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'summon', targets: [other] })
      );
      // A fresh render: the summon above paces the next request by 1 s.
      const closing = fakeRoom(rights);
      const { result: fresh } = render(closing);
      let closed = false;
      await act(async () => {
        closed = await fresh.current.closeForEveryone({
          surface: 'tool',
          toolId: 'polls',
        });
      });
      expect(closed).toBe(true);
      expect(closing.closeActivityForEveryone).toHaveBeenCalledOnce();
    });

  const others = {
    participant: { role: 'speaker' as const },
    viewer: { role: 'viewer' as const },
  };
  for (const [name, rights] of Object.entries(others))
    it(`does not offer the ${name} Summon or Follow leadership`, () => {
      const room = fakeRoom(rights);
      const { result } = render(room);
      expect(result.current.allowed).toBe(false);
      expect(result.current.setAutoAccept).toBeUndefined();
      act(() => result.current.summon([other]));
      act(() => result.current.startLeading('everyone'));
      expect(room.requestNavigation).not.toHaveBeenCalled();
    });

  it('drops leadership as soon as the co-host grant is revoked', () => {
    const room = fakeRoom({ role: 'speaker', classRole: 'cohost' });
    const { result, rerender } = render(room);
    expect(result.current.allowed).toBe(true);
    (room.state as { classRole: string }).classRole = 'participant';
    rerender();
    expect(result.current.allowed).toBe(false);
  });
});
