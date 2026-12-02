import { describe, expect, it } from 'vitest';
import { signMeetJoinToken } from './realtime-token';

const account = '7d7c8a52-0b52-4b8f-9d0e-3f7b4c1f2a10';
const device = '2a6d3c9e-7b1f-4e2a-8c5d-9f0a1b2c3d02';
const room = {
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  mode: 'call',
  role: 'speaker',
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
} as const;

describe('signMeetJoinToken', () => {
  it('binds a person’s device token to their account', () => {
    const { payload } = signMeetJoinToken({
      ...room,
      accountId: account,
      userId: device,
    });
    expect(payload.userId).toBe(device);
    expect(payload.accountId).toBe(account);
    expect(payload.guest).toBeUndefined();
  });

  it('refuses a person’s token without their account', () => {
    expect(() =>
      // @ts-expect-error: the type requires the account outside server calls.
      signMeetJoinToken({ ...room, userId: device })
    ).toThrow(/account/);
  });

  it('signs a server call without an account', () => {
    const { payload } = signMeetJoinToken({
      ...room,
      role: 'host',
      service: true,
      userId: account,
    });
    expect(payload.accountId).toBeUndefined();
    expect(payload.scopes).toContain('meet:server');
  });
});
