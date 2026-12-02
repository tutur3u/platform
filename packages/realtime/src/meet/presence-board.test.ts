import { describe, expect, it, vi } from 'vitest';
import {
  boardPresenceKey,
  signBoardPresenceClaim,
  verifyBoardPresenceClaim,
} from './board-presence';
import {
  MeetCommandExecutor,
  MEET_PRESENCE_UPDATES_PER_MINUTE,
} from './command-executor';
import { meetRealtimeClientMessageSchema } from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  type MeetRoomOutcome,
} from './room';
import { roomCommand } from './room-settings-gate';

const secret = 'board-presence-test-secret';
const hostId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const accountId = '1c7f1f0e-7a43-4c8e-9a1b-2f9d6f1e5a10';
const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const wsId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const roomId = `${wsId}:${meetingId}`;
const boardId = '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const key = boardPresenceKey(secret, meetingId, boardId);
const media = {
  audioEnabled: false,
  videoEnabled: false,
  screenEnabled: false,
};
const future = Math.floor(Date.now() / 1000) + 600;

const host = meetRealtimeTokenPayloadSchema.parse({
  role: 'host',
  admission: 'open',
  userId: hostId,
  accountId,
  displayName: 'Host',
  roomId,
  meetingId,
  wsId,
  exp: 2_000_000_000,
  limits: {},
  scopes: getMeetRealtimeScopesForRole('host'),
});

const claim = (over: Partial<Parameters<typeof signBoardPresenceClaim>[1]>) =>
  signBoardPresenceClaim(secret, {
    roomId,
    accountId,
    key,
    exp: future,
    ...over,
  });

const update = (
  state: ReturnType<typeof createMeetRoomSnapshot>,
  fields: Record<string, unknown>,
  {
    env = { MEET_REALTIME_TOKEN_SECRET: secret },
    token = host,
    now,
  }: { env?: object; token?: typeof host; now?: string } = {}
) => {
  const command = roomCommand(
    meetRealtimeClientMessageSchema.parse({
      type: 'presence.update',
      media,
      ...fields,
    }),
    token,
    env
  );
  return applyMeetRoomCommand(state, { ...command, now: now ?? command.now })
    .state;
};

const joined = () =>
  admitOrHold(createMeetRoomSnapshot(), host, new Date().toISOString()).state;

describe('board presence keys', () => {
  it('derives a key only the server can make, never the board id', () => {
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).not.toContain(boardId.slice(0, 8));
    expect(boardPresenceKey(secret, meetingId, boardId)).toBe(key);
    const otherKey = ['another', 'room', 'key'].join('-');
    expect(boardPresenceKey(otherKey, meetingId, boardId)).not.toBe(key);
    expect(
      boardPresenceKey(secret, '7d9e0c51-0b7c-4f5e-9d2c-1a2b3c4d5e6f', boardId)
    ).not.toBe(key);
  });

  it('verifies a claim only for its own room, account and lifetime', () => {
    const sender = { roomId, accountId, nowSeconds: future - 60 };
    expect(verifyBoardPresenceClaim(claim({}), secret, sender)).toEqual({
      key,
      exp: future,
    });
    expect(
      verifyBoardPresenceClaim(claim({}), secret, { ...sender, guest: true })
    ).toBeNull();
    expect(
      verifyBoardPresenceClaim(
        claim({ roomId: `${wsId}:other` }),
        secret,
        sender
      )
    ).toBeNull();
    expect(
      verifyBoardPresenceClaim(claim({}), secret, {
        ...sender,
        accountId: hostId,
      })
    ).toBeNull();
    expect(
      verifyBoardPresenceClaim(claim({}), secret, {
        ...sender,
        accountId: undefined,
      })
    ).toBeNull();
    expect(
      verifyBoardPresenceClaim(claim({ exp: future - 120 }), secret, sender)
    ).toBeNull();
    expect(verifyBoardPresenceClaim(claim({}), 'wrong', sender)).toBeNull();
    const [body] = claim({}).split('.');
    expect(
      verifyBoardPresenceClaim(`${body}.forged`, secret, sender)
    ).toBeNull();
  });
});

describe('presence board', () => {
  it('names a board only from a claim the room verifies', () => {
    const opened = update(joined(), {
      activeActivityId: 'board',
      activeBoardClaim: claim({}),
    });
    expect(opened.presence[hostId]).toMatchObject({
      activeBoardKey: key,
      activeBoardExpiresAt: future,
    });
    // A media-only update or refocusing the board leaves the board as it was.
    const kept = update(update(opened, {}), { activeActivityId: 'board' });
    expect(kept.presence[hostId]?.activeBoardKey).toBe(key);
    const cleared = update(kept, { activeBoardClaim: null });
    expect(cleared.presence[hostId]).not.toHaveProperty('activeBoardKey');
  });

  it('clears the board when its holder moves to another activity', () => {
    const opened = update(joined(), {
      activeActivityId: 'board',
      activeBoardClaim: claim({}),
    });
    for (const activeActivityId of ['document', null]) {
      const moved = update(opened, { activeActivityId }).presence[hostId];
      expect(moved).not.toHaveProperty('activeBoardKey');
      expect(moved).not.toHaveProperty('activeBoardExpiresAt');
    }
  });

  it('drops a board claim it cannot verify', () => {
    const opened = update(joined(), { activeBoardClaim: claim({}) });
    for (const forged of [
      key,
      claim({ accountId: hostId }),
      claim({ roomId: `${wsId}:other` }),
    ])
      expect(
        update(opened, { activeBoardClaim: forged }).presence[hostId]
      ).not.toHaveProperty('activeBoardKey');
    // A runtime without the secret verifies nothing.
    expect(
      update(joined(), { activeBoardClaim: claim({}) }, { env: {} }).presence[
        hostId
      ]
    ).not.toHaveProperty('activeBoardKey');
    // An anonymous guest never names a board, even with a genuine claim.
    const guest = { ...host, guest: true as const };
    expect(
      update(joined(), { activeBoardClaim: claim({}) }, { token: guest })
        .presence[hostId]
    ).not.toHaveProperty('activeBoardKey');
  });

  it('drops a board key once its claim lapses while its holder stays', () => {
    const soon = Math.floor(Date.now() / 1000) + 5;
    const opened = update(joined(), {
      activeActivityId: 'board',
      activeBoardClaim: claim({ exp: soon }),
    });
    expect(opened.presence[hostId]?.activeBoardKey).toBe(key);
    // The next presence update past the expiry sweeps the lapsed key.
    const swept = update(
      opened,
      {},
      { now: new Date((soon + 1) * 1000).toISOString() }
    ).presence[hostId];
    expect(swept?.activeActivityId).toBe('board');
    expect(swept).not.toHaveProperty('activeBoardKey');
    expect(swept).not.toHaveProperty('activeBoardExpiresAt');
  });

  it('never accepts a bare board key from the browser', () => {
    const parsed = meetRealtimeClientMessageSchema.parse({
      type: 'presence.update',
      media,
      activeBoardKey: key,
    });
    expect(parsed).not.toHaveProperty('activeBoardKey');
  });

  it('limits presence per account before checking any board claim', async () => {
    let state = joined();
    let commits = 0;
    const executor = new MeetCommandExecutor();
    const limited = { ...host, roomId: `${roomId}-${Math.random()}` };
    // A second device of the same account shares the account's budget.
    const otherDevice = {
      ...limited,
      userId: '6a0d8e4b-3f2c-4b1a-9e8d-7c6b5a4f3e2d',
    };
    const verify = vi.fn(() => ({ key, exp: future }));
    for (let index = 0; index <= MEET_PRESENCE_UPDATES_PER_MINUTE; index += 1)
      await executor.run(
        {
          message: meetRealtimeClientMessageSchema.parse({
            type: 'presence.update',
            media,
            activeBoardClaim: 'claim',
          }),
          token: index % 2 === 0 ? limited : otherDevice,
          now: new Date().toISOString(),
          boardClaim: verify,
        },
        {
          read: () => state,
          commit: (result: MeetRoomOutcome) => {
            state = result.state;
            commits += 1;
          },
          runSfu: async () => ({}),
        }
      );
    expect(commits).toBe(MEET_PRESENCE_UPDATES_PER_MINUTE);
    expect(verify).toHaveBeenCalledTimes(MEET_PRESENCE_UPDATES_PER_MINUTE);
  });
});
