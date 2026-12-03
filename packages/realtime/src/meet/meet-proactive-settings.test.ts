import { describe, expect, it } from 'vitest';
import {
  admitProactiveMira,
  reserveMiraProactiveBudget,
} from './meet-proactive';
import {
  effectiveProactiveSettings,
  MEET_PROACTIVE_SERVER_LIMITS,
  PLATFORM_PROACTIVE_SETTINGS,
} from './meet-proactive-settings';
import { meetWorkspaceRoomDefaultsSchema } from './room-defaults-schema';
import { parseMeetRoomSettingsPatch } from './room-options';

const now = Date.parse('2026-12-03T15:00:00.000Z');
const line = (id: string, body: string, userId = 'asker', ageMs = 1000) => ({
  id,
  body,
  userId,
  createdAt: new Date(now - ageMs).toISOString(),
});
const question = line(
  'q1',
  'What is the difference between mitosis and meiosis?'
);

describe('effectiveProactiveSettings', () => {
  it('starts from the platform values', () => {
    expect(effectiveProactiveSettings(undefined)).toEqual(
      PLATFORM_PROACTIVE_SETTINGS
    );
  });

  it('never widens limits beyond the server maxima', () => {
    const effective = effectiveProactiveSettings({
      miraProactiveRoomLimit: 500,
      miraProactiveAccountLimit: 99,
      miraProactiveDelay: 9999,
      miraProactiveConfidence: 'reckless',
    });
    expect(effective.miraProactiveRoomLimit).toBe(
      MEET_PROACTIVE_SERVER_LIMITS.perWindow
    );
    expect(effective.miraProactiveAccountLimit).toBe(
      MEET_PROACTIVE_SERVER_LIMITS.perAccount
    );
    expect(effective.miraProactiveDelay).toBe(0);
    expect(effective.miraProactiveConfidence).toBe('balanced');
  });

  it('rejects out-of-range patches from hosts and workspace defaults', () => {
    expect(
      parseMeetRoomSettingsPatch({ miraProactiveRoomLimit: 9 }).success
    ).toBe(false);
    expect(parseMeetRoomSettingsPatch({ miraProactiveDelay: 31 }).success).toBe(
      false
    );
    expect(
      meetWorkspaceRoomDefaultsSchema.safeParse({
        miraProactiveAccountLimit: 4,
      }).success
    ).toBe(false);
    const patch = parseMeetRoomSettingsPatch({
      miraProactiveDelay: 5,
      miraProactiveLength: 'brief',
      miraSuggestionQuestions: 4,
    });
    expect(patch.success && patch.data).toMatchObject({
      miraProactiveDelay: 5,
      miraProactiveLength: 'brief',
      miraSuggestionQuestions: 4,
    });
  });
});

describe('admitProactiveMira with room settings', () => {
  it('stays quiet when typed questions are off', () => {
    expect(
      admitProactiveMira(
        { settings: { miraProactiveTyped: false }, chat: [question] },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 409 });
  });

  it('answers members only when the room says so', () => {
    const room = {
      settings: { miraProactiveAudience: 'members' },
      chat: [question],
    };
    expect(
      admitProactiveMira(room, 'asker', 'q1', now, { guest: true, scopes: [] })
    ).toMatchObject({ ok: false, status: 409 });
    expect(
      admitProactiveMira(room, 'asker', 'q1', now, { role: 'host', scopes: [] })
    ).toMatchObject({ ok: true });
    expect(
      admitProactiveMira(room, 'asker', 'q1', now, {
        scopes: ['meet:workspace-member'],
      })
    ).toMatchObject({ ok: true });
    expect(
      admitProactiveMira(room, 'asker', 'q1', now, { scopes: [] })
    ).toMatchObject({ ok: false, status: 409 });
    expect(
      admitProactiveMira(room, 'asker', 'q1', now, {
        guest: true,
        scopes: ['meet:workspace-member'],
      })
    ).toMatchObject({ ok: false, status: 409 });
  });

  it('waits for the room delay and lets a person answer first', () => {
    const settings = { miraProactiveDelay: 10 };
    const fresh = line(
      'q2',
      'Why does the cell wall matter here?',
      'asker',
      2000
    );
    expect(
      admitProactiveMira({ settings, chat: [fresh] }, 'asker', 'q2', now)
    ).toMatchObject({ ok: false, status: 425 });
    const waited = {
      ...fresh,
      createdAt: new Date(now - 10_000).toISOString(),
    };
    expect(
      admitProactiveMira({ settings, chat: [waited] }, 'asker', 'q2', now)
    ).toMatchObject({ ok: true });
    const reply = line('r1', 'It keeps the cell from bursting', 'teacher', 500);
    expect(
      admitProactiveMira(
        { settings, chat: [waited, reply] },
        'asker',
        'q2',
        now
      )
    ).toMatchObject({ ok: false, status: 410 });
    // The asker's own follow-up does not count as someone answering.
    const own = line('a2', 'like in plants specifically', 'asker', 500);
    expect(
      admitProactiveMira({ settings, chat: [waited, own] }, 'asker', 'q2', now)
    ).toMatchObject({ ok: true });
  });

  it('applies the room’s lower budgets', () => {
    const reserved = [{ accountId: 'p1', at: now - 1000 }];
    expect(
      admitProactiveMira(
        {
          settings: { miraProactiveRoomLimit: 1 },
          chat: [question],
          miraProactive: { reserved },
        },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 429 });
    expect(
      admitProactiveMira(
        {
          settings: { miraProactiveAccountLimit: 1 },
          chat: [question],
          miraProactive: { reserved: [{ accountId: 'asker', at: now - 1 }] },
        },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({ ok: false, status: 429 });
  });

  it('hands generation the room’s answer options', () => {
    expect(
      admitProactiveMira(
        {
          settings: {
            miraProactiveConfidence: 'strict',
            miraProactiveLength: 'detailed',
            miraProactiveLanguage: 'vi',
          },
          chat: [question],
        },
        'asker',
        'q1',
        now
      )
    ).toMatchObject({
      ok: true,
      options: { confidence: 'strict', length: 'detailed', language: 'vi' },
    });
  });
});

describe('proactive budget and audience fences', () => {
  const others = (count: number, accountId?: string) => ({
    reserved: Array.from({ length: count }, (_, index) => ({
      accountId: accountId ?? `other-${index}`,
      at: now - 1000,
    })),
  });

  it('clamps any limits a caller passes to the server maxima', () => {
    const wide = { room: 500, account: 99 };
    const { perWindow, perAccount } = MEET_PROACTIVE_SERVER_LIMITS;
    expect(
      reserveMiraProactiveBudget(others(perWindow), 'a', now, undefined, wide)
    ).toMatchObject({ ok: false, status: 429 });
    expect(
      reserveMiraProactiveBudget(
        others(perAccount, 'a'),
        'a',
        now,
        undefined,
        wide
      )
    ).toMatchObject({ ok: false, status: 429 });
    expect(
      reserveMiraProactiveBudget(
        others(perWindow - 1),
        'a',
        now,
        undefined,
        wide
      )
    ).toMatchObject({ ok: true });
  });

  it('keeps the room’s own limits below the maxima', () => {
    const narrow = { room: 2, account: 1 };
    expect(
      reserveMiraProactiveBudget(others(2), 'a', now, undefined, narrow)
    ).toMatchObject({ ok: false, status: 429 });
    expect(
      reserveMiraProactiveBudget(others(1, 'a'), 'a', now, undefined, narrow)
    ).toMatchObject({ ok: false, status: 429 });
  });

  it('treats an asker it was not told about as outside a members-only room', () => {
    const room = {
      settings: { miraProactiveAudience: 'members' },
      chat: [question],
    };
    expect(admitProactiveMira(room, 'asker', 'q1', now)).toMatchObject({
      ok: false,
      status: 409,
    });
    // Everyone rooms still answer such an asker.
    expect(
      admitProactiveMira({ chat: [question] }, 'asker', 'q1', now)
    ).toMatchObject({ ok: true });
  });

  it('answers spoken questions unless a host turns them off', () => {
    expect(effectiveProactiveSettings(undefined).miraProactiveSpoken).toBe(
      true
    );
    expect(
      effectiveProactiveSettings({ miraProactiveSpoken: false })
        .miraProactiveSpoken
    ).toBe(false);
  });
});
