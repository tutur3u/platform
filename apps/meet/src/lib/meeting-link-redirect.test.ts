import { meetingDetailsPath } from '@tuturuuu/meet-core/features/call/lib/meeting-details-path';
import { decodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import { describe, expect, it } from 'vitest';
import { meetingLinkRedirect } from './meeting-link-redirect';

const MEETING = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const go = (path: string, query = '') =>
  meetingLinkRedirect(path, new URLSearchParams(query));

describe('meetingLinkRedirect', () => {
  it('sends a bare meeting URL to a room code that decodes to the meeting', () => {
    for (const path of [
      `/ws/meetings/${MEETING}`,
      `/personal/meetings/${MEETING.toUpperCase()}`,
      `/en/ws/meetings/${MEETING}/`,
    ]) {
      const target = go(path);
      const code = target?.split('/r/')[1];
      expect(code && decodeRoomCode(code)).toBe(MEETING);
    }
    expect(go(`/vi/ws/meetings/${MEETING}`)).toMatch(/^\/vi\/r\/[0-9a-z-]+$/u);
  });

  it('leaves every other path alone', () => {
    for (const path of [
      `/ws/meetings/${MEETING}/recordings`,
      `/ws/meetings`,
      `/ws/meetings/not-a-uuid`,
      `/api/meetings/${MEETING}`,
      `/api/v1/meetings/${MEETING}`,
      `/fr/ws/meetings/${MEETING}`,
      `/ws/plans/${MEETING}`,
      `/r/${MEETING}`,
      `/w%2Fs/meetings/${MEETING}`,
      `//evil.example/meetings/${MEETING}`,
      `/_next/meetings/${MEETING}.js`,
      `/_next/meetings/${MEETING}`,
      `/_next/data/build/ws/meetings/${MEETING}.json`,
      `//ws/meetings/${MEETING}`,
      `/ws//meetings/${MEETING}`,
      `/ws/meetings//${MEETING}`,
      `/ws/meetings/${MEETING}//`,
      `/.well-known/meetings/${MEETING}`,
      `/ws/meetings/${MEETING}%2F`,
      `/ws\\x/meetings/${MEETING}`,
      `/vi/api/meetings/${MEETING}`,
      // Route literals are case-sensitive; only the id's hex may be uppercase.
      `/EN/ws/meetings/${MEETING}`,
      `/Vi/ws/meetings/${MEETING}`,
      `/ws/Meetings/${MEETING}`,
      `/ws/MEETINGS/${MEETING}`,
      `/ws/meetings/${MEETING.replace('a', 'g')}`,
    ])
      expect(go(path), path).toBeNull();
  });

  it('keeps the details view', () => {
    expect(go(`/ws/meetings/${MEETING}`, 'view=details')).toBeNull();
    // Any `view=details`, not only the first `view`, keeps the page.
    expect(go(`/ws/meetings/${MEETING}`, 'view=x&view=details')).toBeNull();
    expect(go(`/ws/meetings/${MEETING}`, 'view=x')).not.toBeNull();
    const [path, query] = meetingDetailsPath('ws', MEETING).split('?');
    expect(go(path!, query)).toBeNull();
  });
});
