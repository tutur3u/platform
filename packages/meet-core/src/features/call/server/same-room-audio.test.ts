import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUserById: vi.fn(),
  isStaffSession: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    auth: { admin: { getUserById: mocks.getUserById } },
  }),
}));
vi.mock('@tuturuuu/utils/email/staff-session', () => ({
  isVerifiedTuturuuuStaffSession: mocks.isStaffSession,
}));

import {
  isMeetSameRoomAudioAllowedForActor,
  isMeetSameRoomAudioEnabled,
  isMeetSameRoomAudioStaffOnly,
  isVerifiedMeetStaffUser,
} from './same-room-audio';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('same-room audio server flags and staff gate', () => {
  it('defaults kill switch to false and enables only on exact string true', () => {
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', '');
    expect(isMeetSameRoomAudioEnabled()).toBe(false);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', 'false');
    expect(isMeetSameRoomAudioEnabled()).toBe(false);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', '1');
    expect(isMeetSameRoomAudioEnabled()).toBe(false);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', 'TRUE');
    expect(isMeetSameRoomAudioEnabled()).toBe(false);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', 'true');
    expect(isMeetSameRoomAudioEnabled()).toBe(true);
  });

  it('defaults staff-only gate to true unless MEET_SAME_ROOM_AUDIO_STAFF_ONLY is exact string false', () => {
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_STAFF_ONLY', '');
    expect(isMeetSameRoomAudioStaffOnly()).toBe(true);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_STAFF_ONLY', 'true');
    expect(isMeetSameRoomAudioStaffOnly()).toBe(true);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_STAFF_ONLY', 'FALSE');
    expect(isMeetSameRoomAudioStaffOnly()).toBe(true);

    vi.stubEnv('MEET_SAME_ROOM_AUDIO_STAFF_ONLY', 'false');
    expect(isMeetSameRoomAudioStaffOnly()).toBe(false);
  });

  it.each([undefined, null, '', 'external@example.com'])(
    'rejects an ineligible email hint (%s) before looking up the user',
    async (email) => {
      expect(await isVerifiedMeetStaffUser('user-1', email)).toBe(false);
      expect(mocks.getUserById).not.toHaveBeenCalled();
    }
  );

  it('denies staff access after one second when Auth does not respond', async () => {
    vi.useFakeTimers();
    mocks.getUserById.mockImplementation(() => new Promise(() => {}));
    const onResult = vi.fn();

    void isVerifiedMeetStaffUser('user-staff', 'staff@tuturuuu.com').then(
      onResult
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.getUserById).toHaveBeenCalledExactlyOnceWith('user-staff');
    expect(onResult).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onResult).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('enforces kill switch first, then verified @tuturuuu.com staff session during trial', async () => {
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', 'false');
    expect(
      await isMeetSameRoomAudioAllowedForActor({
        userId: 'user-1',
        email: 'staff@tuturuuu.com',
        verifiedStaff: true,
      })
    ).toBe(false);
    expect(mocks.getUserById).not.toHaveBeenCalled();

    // Staff-only trial enabled: guests and non-staff denied without Auth lookup.
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_ENABLED', 'true');
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_STAFF_ONLY', 'true');
    expect(
      await isMeetSameRoomAudioAllowedForActor({
        userId: 'guest-1',
        guest: true,
      })
    ).toBe(false);
    expect(
      await isMeetSameRoomAudioAllowedForActor({
        userId: 'user-2',
        email: 'external@example.com',
      })
    ).toBe(false);
    expect(mocks.getUserById).not.toHaveBeenCalled();

    // Subject-bound live Auth verification for @tuturuuu.com email.
    mocks.getUserById.mockResolvedValue({
      data: { user: { id: 'user-staff', email: 'staff@tuturuuu.com' } },
      error: null,
    });
    mocks.isStaffSession.mockReturnValue(true);
    expect(
      await isMeetSameRoomAudioAllowedForActor({
        userId: 'user-staff',
        email: 'staff@tuturuuu.com',
      })
    ).toBe(true);
    expect(mocks.getUserById).toHaveBeenCalledWith('user-staff');

    // Unverified staff Auth check fails closed.
    mocks.isStaffSession.mockReturnValue(false);
    expect(
      await isVerifiedMeetStaffUser('user-staff', 'staff@tuturuuu.com')
    ).toBe(false);

    // GA mode (MEET_SAME_ROOM_AUDIO_STAFF_ONLY=false) admits non-staff while kill switch is on.
    vi.stubEnv('MEET_SAME_ROOM_AUDIO_STAFF_ONLY', 'false');
    expect(
      await isMeetSameRoomAudioAllowedForActor({
        userId: 'guest-1',
        guest: true,
      })
    ).toBe(true);
  });
});
