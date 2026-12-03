import { describe, expect, it } from 'vitest';
import { canReadMeetingRecordings } from './recording-access';

describe('canReadMeetingRecordings', () => {
  it('follows the room decision', () => {
    expect(canReadMeetingRecordings({ canReadRecordings: true }, false)).toBe(
      true
    );
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, shareRecordings: false },
        true
      )
    ).toBe(false);
  });

  it('approves workspace members only while recordings are shared', () => {
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, shareRecordings: true },
        true
      )
    ).toBe(true);
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, shareRecordings: true },
        false
      )
    ).toBe(false);
    expect(canReadMeetingRecordings({}, true)).toBe(false);
  });
});
