import { encodeRoomCode, meetRoomUrl } from '@tuturuuu/utils/meet-room-code';
import { describe, expect, it } from 'vitest';
import { eventJoinUrl } from './event-join-url';

const id = '5e5217de-7c60-4f8e-9e6a-1a2b3c4d5e6f';
const at = (location: string) => eventJoinUrl({ location });

describe('the address behind Join', () => {
  it('opens a Tuturuuu Meet room from the event or its location', () => {
    expect(
      eventJoinUrl({
        location: '',
        scheduling_metadata: { type: 'tuturuuu_meeting', meeting_id: id },
      } as Parameters<typeof eventJoinUrl>[0])
    ).toBe(meetRoomUrl(id));
    expect(at(meetRoomUrl(id))).toBe(meetRoomUrl(id));
  });

  it('builds the room address itself, without what was written after it', () => {
    const url = `https://tuturuuu.com/meet/r/${encodeRoomCode(id)}`;
    expect(at(`${url}?next=https://evil.example#x`)).toBe(meetRoomUrl(id));
  });

  it.each([
    'https://meet.google.com/abc-defg-hij',
    'https://us02web.zoom.us/j/123456789',
    'https://teams.microsoft.com/l/meetup-join/x',
  ])('accepts the known meeting service at %s', (url) => {
    expect(at(url)).toBe(url);
  });

  it.each([
    '',
    'Room 4, second floor',
    'http://meet.google.com/abc-defg-hij',
    'javascript:alert(1)//meet.google.com',
    'https://meet.google.com.evil.example/abc',
    'https://evilzoom.us/j/1',
    'https://meet.google.com@evil.example/abc',
    'https://user:pass@meet.google.com/abc',
    'https://tuturuuu.com/settings',
    'https://tuturuuu.com/meet/r/not-a-room',
  ])('shows no button for %j', (location) => {
    expect(at(location)).toBeUndefined();
  });

  it('ignores a meeting id that is not one', () => {
    expect(
      eventJoinUrl({
        location: '',
        scheduling_metadata: { type: 'tuturuuu_meeting', meeting_id: '../x' },
      } as Parameters<typeof eventJoinUrl>[0])
    ).toBeUndefined();
  });
});
