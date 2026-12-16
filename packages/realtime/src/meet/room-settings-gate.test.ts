import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import type { RoomBudget } from './room-budget';
import { resolveRoomSettingsPatch, roomCommand } from './room-settings-gate';

const wsId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const base = {
  exp: 2000000000,
  limits: {},
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  mode: 'call',
  roomId: 'room',
  scopes: [],
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  wsId,
};
const host = meetRealtimeTokenPayloadSchema.parse({ ...base, role: 'host' });
const guest = meetRealtimeTokenPayloadSchema.parse({
  ...base,
  role: 'speaker',
});
const active = {
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
};
const accepted = { ...host, scopes: ['meet:notes-sharing'] };
const status = (result: unknown) =>
  result instanceof Response ? result.status : 'settings';

it('requires a paid call capacity to change class viewer mode through room-state', () => {
  const paid = meetRealtimeTokenPayloadSchema.parse({
    ...base,
    role: 'host',
    limits: { maxPublishers: 50 },
  });
  const patch = { viewersByDefault: true };
  expect(status(resolveRoomSettingsPatch(patch, undefined, host, active))).toBe(
    403
  );
  expect(
    resolveRoomSettingsPatch(patch, undefined, paid, active)
  ).toMatchObject(patch);
});

describe('room-state settings write (authoritative note-sharing gate)', () => {
  it('denies enabling note sharing for disabled workspaces', () => {
    for (const env of [
      { MEET_AI_DISABLED: 'true' },
      { MEET_AI_DISABLED: 'garbage' },
      { MEET_AI_DISABLED_WORKSPACE_IDS: wsId },
      {},
      undefined,
    ]) {
      for (const body of [
        { shareNotes: true },
        { shareNotesAfterMeeting: true },
      ])
        expect(
          status(resolveRoomSettingsPatch(body, undefined, accepted, env))
        ).toBe(403);
    }
  });
  it('explains temporary unavailability', async () => {
    const result = resolveRoomSettingsPatch(
      { shareNotes: true },
      undefined,
      host,
      { MEET_AI_DISABLED: 'true' }
    );
    expect(result).toBeInstanceOf(Response);
    if (result instanceof Response)
      expect(await result.json()).toMatchObject({
        code: 'MEET_AI_WORKSPACE_NOT_ENABLED',
      });
  });
  it('requires server authorization for the write', () => {
    expect(
      resolveRoomSettingsPatch(
        { shareNotes: true },
        undefined,
        accepted,
        active
      )
    ).toMatchObject({ shareNotes: true });
    expect(
      status(
        resolveRoomSettingsPatch({ shareNotes: true }, undefined, host, active)
      )
    ).toBe(403);
    expect(
      status(
        resolveRoomSettingsPatch({ shareNotes: true }, undefined, accepted, {
          ...active,
          MEET_AI_DISABLED: 'true',
        })
      )
    ).toBe(403);
  });
  it('always allows turning sharing off and unrelated settings', () => {
    expect(
      resolveRoomSettingsPatch(
        { shareNotes: false },
        { shareNotes: true },
        host,
        { MEET_AI_DISABLED: 'true' }
      )
    ).toMatchObject({ shareNotes: false });
    expect(
      resolveRoomSettingsPatch({ saveChat: true }, undefined, host, {
        MEET_AI_DISABLED: 'true',
      })
    ).toMatchObject({ saveChat: true });
  });
  it('keeps the host-only and validation rules', () => {
    expect(
      status(
        resolveRoomSettingsPatch({ saveChat: true }, undefined, guest, active)
      )
    ).toBe(403);
    expect(
      status(
        resolveRoomSettingsPatch({ shareNotes: 'yes' }, undefined, host, active)
      )
    ).toBe(400);
  });
  it('never allows enable through a browser socket', () => {
    expect(
      roomCommand({ type: 'presence.join' }, accepted, active).notesEligible
    ).toBeUndefined();
  });
});

describe('room size limits', () => {
  const planned = (maxParticipants: number) =>
    meetRealtimeTokenPayloadSchema.parse({
      ...base,
      role: 'host',
      limits: { maxParticipants },
    });

  it('checks the changed settings, not the ones the room already holds', () => {
    const current = {
      shareNotes: false,
      maxParticipants: 50,
      admissionClosed: true,
    };
    for (const token of [planned(20), host])
      expect(
        resolveRoomSettingsPatch({ saveChat: false }, current, token, active)
      ).toMatchObject({ saveChat: false, maxParticipants: 50 });
  });

  it('refuses a size above the plan or the running room, and any size without a limit', () => {
    const budget = { maxParticipants: 50 } as RoomBudget;
    const result = (size: number, token = planned(100), room = budget) =>
      status(
        resolveRoomSettingsPatch(
          { maxParticipants: size },
          undefined,
          token,
          active,
          room
        )
      );
    expect(result(50)).toBe('settings');
    expect(result(51)).toBe(403);
    expect(result(21, planned(20))).toBe(403);
    expect(
      status(
        resolveRoomSettingsPatch(
          { admissionClosed: true },
          undefined,
          host,
          active
        )
      )
    ).toBe(403);
  });
});
