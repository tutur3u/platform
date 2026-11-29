import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { isMeetSameRoomAudioEnabled } from './same-room-audio';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('isMeetSameRoomAudioEnabled', () => {
  it('defaults to false and enables only on the exact string true', () => {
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
});
