import { describe, expect, it } from 'vitest';
import {
  canReadEndedCallRecordings,
  canReadMeetingRecordings,
} from './recording-access';

describe('canReadMeetingRecordings', () => {
  it('follows the room decision', () => {
    expect(canReadMeetingRecordings({ canReadRecordings: true }, false)).toBe(
      true
    );
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, memberCanReadRecordings: false },
        true
      )
    ).toBe(false);
  });

  it('approves workspace members only while the room lets membership count', () => {
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, memberCanReadRecordings: true },
        true
      )
    ).toBe(true);
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, memberCanReadRecordings: true },
        false
      )
    ).toBe(false);
    expect(canReadMeetingRecordings({}, true)).toBe(false);
  });

  it('grants nothing by membership to an account the room revoked', () => {
    expect(
      canReadMeetingRecordings(
        { canReadRecordings: false, memberCanReadRecordings: false },
        true
      )
    ).toBe(false);
  });
});

describe('canReadEndedCallRecordings', () => {
  const state = (
    shareRecordings: boolean,
    admission = 'admitted' as const
  ) => ({
    settings: { shareRecordings },
    admission,
  });

  it('needs shared recordings and an admitted viewer or a member', () => {
    expect(canReadEndedCallRecordings(true, false, state(false))).toBe(true);
    expect(canReadEndedCallRecordings(false, false, state(false))).toBe(false);
    expect(canReadEndedCallRecordings(false, false, state(true))).toBe(true);
    expect(
      canReadEndedCallRecordings(false, true, {
        settings: { shareRecordings: true },
        admission: 'waiting',
      })
    ).toBe(true);
    expect(
      canReadEndedCallRecordings(false, false, {
        settings: { shareRecordings: true },
        admission: 'denied',
      })
    ).toBe(false);
  });
});
