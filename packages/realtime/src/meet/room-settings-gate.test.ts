import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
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
const listed = {
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
  MEET_AI_ENABLED_WORKSPACE_IDS: ` ${wsId.toUpperCase()} `,
};
const status = (result: unknown) =>
  result instanceof Response ? result.status : 'settings';

it('requires a paid call capacity to change class viewer mode through room-state', () => {
  const paid = meetRealtimeTokenPayloadSchema.parse({
    ...base,
    role: 'host',
    limits: { maxPublishers: 50 },
  });
  const patch = { viewersByDefault: true };
  expect(status(resolveRoomSettingsPatch(patch, undefined, host, listed))).toBe(
    403
  );
  expect(
    resolveRoomSettingsPatch(patch, undefined, paid, listed)
  ).toMatchObject(patch);
});

describe('room-state settings write (authoritative note-sharing gate)', () => {
  it('denies enabling note sharing for disabled workspaces', () => {
    for (const env of [
      { MEET_AI_DISABLED: 'true' },
      { MEET_AI_DISABLED: 'garbage' },
      { MEET_AI_DISABLED_WORKSPACE_IDS: wsId },
      {
        MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
        MEET_AI_ENABLED_WORKSPACE_IDS: 'x',
      },
      {
        MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
        MEET_AI_ENABLED_WORKSPACE_IDS: `x, ${wsId}`,
      },
      {
        MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
        MEET_AI_ENABLED_WORKSPACE_IDS: '',
      },
      {
        MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
        MEET_AI_ENABLED_WORKSPACE_IDS: '*',
      },
      {},
      undefined,
    ]) {
      for (const body of [
        { shareNotes: true },
        { shareNotesAfterMeeting: true },
      ])
        expect(
          status(resolveRoomSettingsPatch(body, undefined, host, env))
        ).toBe(403);
    }
  });
  it('requires the reviewed opt-in when paid-and-staff uses an empty workspace list', async () => {
    const unconfiguredWorker = {
      ...listed,
      MEET_AI_ENABLED_WORKSPACE_IDS: '',
    };
    const patch = { shareNotesAfterMeeting: true };
    const refused = resolveRoomSettingsPatch(
      patch,
      undefined,
      host,
      unconfiguredWorker
    );
    expect(status(refused)).toBe(403);
    expect(await (refused as Response).text()).toBe(
      'Meet AI is temporarily unavailable'
    );
    expect(
      resolveRoomSettingsPatch(patch, undefined, host, {
        ...unconfiguredWorker,
        MEET_AI_ALL_WORKSPACES: 'reviewed-allow-all-2026-11-20',
      })
    ).toMatchObject(patch);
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
      expect(await result.text()).toBe('Meet AI is temporarily unavailable');
  });
  it('allows enabling only for an explicitly listed workspace', () => {
    expect(
      resolveRoomSettingsPatch({ shareNotes: true }, undefined, host, listed)
    ).toMatchObject({ shareNotes: true });
    expect(
      status(
        resolveRoomSettingsPatch({ shareNotes: true }, undefined, host, {
          ...listed,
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
        resolveRoomSettingsPatch({ saveChat: true }, undefined, guest, listed)
      )
    ).toBe(403);
    expect(
      status(
        resolveRoomSettingsPatch({ shareNotes: 'yes' }, undefined, host, listed)
      )
    ).toBe(400);
  });
  it('derives command eligibility from the injected binding only', () => {
    const message = { type: 'presence.join' as const };
    expect(roomCommand(message, host, listed).notesEligible).toBe(true);
    expect(roomCommand(message, host, undefined).notesEligible).toBe(false);
    expect(roomCommand(message, host, {}).notesEligible).toBe(false);
    expect(
      roomCommand(message, host, {
        MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
        MEET_AI_ENABLED_WORKSPACE_IDS: 'x',
      }).notesEligible
    ).toBe(false);
  });
});
