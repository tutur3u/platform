import { describe, expect, it } from 'vitest';
import {
  applyScenarioSharingPolicy,
  assertScenarioSharingChange,
  hostOnlyNotes,
  MEET_SCENARIO_SHARING_REFUSED,
  SCENARIO_SHARING_OFF,
  ScenarioSharingRefusedError,
} from './sharing-policy';

const ON = [
  { shareNotes: true },
  { shareNotesAfterMeeting: true },
  { publicLinkPreview: true },
];

describe('scenario sharing writes', () => {
  it.each(['dedicated', 'activity'] as const)(
    'refuses turning sharing or the preview on in %s mode',
    (mode) => {
      for (const settings of ON) {
        expect(() => assertScenarioSharingChange(mode, settings)).toThrow(
          ScenarioSharingRefusedError
        );
      }
      try {
        assertScenarioSharingChange(mode, { shareNotes: true });
      } catch (error) {
        expect(error).toMatchObject({
          status: 403,
          code: MEET_SCENARIO_SHARING_REFUSED,
        });
      }
    }
  );

  it.each(['dedicated', 'activity', 'unknown', null] as const)(
    'always accepts turning everything off (%s)',
    (mode) => {
      expect(() =>
        assertScenarioSharingChange(mode, SCENARIO_SHARING_OFF)
      ).not.toThrow();
      expect(() =>
        assertScenarioSharingChange(mode, { publicLinkPreview: false })
      ).not.toThrow();
    }
  );

  it('refuses turning sharing on as unavailable when the session lookup failed', () => {
    for (const settings of ON)
      expect(() => assertScenarioSharingChange('unknown', settings)).toThrow(
        'meet_room_policy_unavailable'
      );
    expect(() =>
      assertScenarioSharingChange('unknown', SCENARIO_SHARING_OFF)
    ).not.toThrow();
  });

  it('leaves ordinary meetings free to turn sharing on', () => {
    for (const settings of ON)
      expect(() => assertScenarioSharingChange(null, settings)).not.toThrow();
  });
});

describe('scenario sharing reads', () => {
  const stored = {
    canReadNotes: true,
    ended: false,
    settings: {
      shareNotes: true,
      shareNotesAfterMeeting: true,
      publicLinkPreview: true,
    },
  };

  it.each(['dedicated', 'activity', 'unknown'] as const)(
    'reports sharing and the preview off in %s mode, whatever was stored',
    (mode) => {
      const policy = applyScenarioSharingPolicy(stored, mode, false);
      expect(policy.settings).toEqual(SCENARIO_SHARING_OFF);
      expect(policy.canReadNotes).toBe(false);
      expect(policy.ended).toBe(false);
    }
  );

  it('keeps the host able to read notes in a scenario session', () => {
    expect(
      applyScenarioSharingPolicy(stored, 'dedicated', true).canReadNotes
    ).toBe(true);
  });

  it('keeps notes host-only in dedicated rooms and when the lookup failed', () => {
    expect(hostOnlyNotes('dedicated')).toBe(true);
    expect(hostOnlyNotes('unknown')).toBe(true);
    expect(hostOnlyNotes('activity')).toBe(false);
    expect(hostOnlyNotes(null)).toBe(false);
  });

  it('leaves an ordinary meeting policy unchanged', () => {
    expect(applyScenarioSharingPolicy(stored, null, false)).toBe(stored);
  });
});
