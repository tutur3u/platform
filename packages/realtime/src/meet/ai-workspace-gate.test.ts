import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EASY_CENTER_WORKSPACE_ID,
  passesMeetAiOperatorControls,
  isMeetAiHardDenied,
  resetMeetAiGateWarnings,
} from './ai-workspace-gate';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const OTHER = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const EC = '00000000-0000-4000-8000-0000000000ee';
const allow = () => ({
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
});

describe('Meet AI workspace gate operator controls', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    resetMeetAiGateWarnings();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it('uses a synthetic protected workspace fixture', () => {
    expect(EC).toBe('00000000-0000-4000-8000-0000000000ee');
  });

  it('denies a missing or blank workspace id', () => {
    for (const ws of [null, undefined, '', '   '])
      expect(passesMeetAiOperatorControls(ws, allow())).toBe(false);
  });

  it('denies Easy Center even when the configured protected list names a different workspace', () => {
    expect(
      passesMeetAiOperatorControls(EASY_CENTER_WORKSPACE_ID, allow())
    ).toBe(false);
  });

  it.each([
    undefined,
    '1',
    'true',
    ' TRUE ',
    'FALSE',
    'False',
    ' false',
    'false ',
    ' 0',
    '',
    'garbage',
    'off',
    'no',
  ])('kill switch %j denies every workspace', (MEET_AI_DISABLED) => {
    const env = { ...allow(), MEET_AI_DISABLED };
    expect(passesMeetAiOperatorControls(WS, env)).toBe(false);
    expect(passesMeetAiOperatorControls(OTHER, env)).toBe(false);
  });

  it.each([true, 1, 0, null, {}])(
    'non-string kill switch %j denies every workspace',
    (MEET_AI_DISABLED) => {
      expect(
        passesMeetAiOperatorControls(WS, { ...allow(), MEET_AI_DISABLED })
      ).toBe(false);
    }
  );

  it.each(['0', 'false'])(
    'kill switch %j is off and passes operator controls',
    (MEET_AI_DISABLED) => {
      expect(
        passesMeetAiOperatorControls(WS, { ...allow(), MEET_AI_DISABLED })
      ).toBe(true);
      expect(passesMeetAiOperatorControls(WS, { MEET_AI_DISABLED })).toBe(
        false
      );
    }
  );

  it('denies an absent switch even when every other control admits the workspace', () => {
    const { MEET_AI_DISABLED: _disabled, ...env } = allow();
    expect(isMeetAiHardDenied(WS, env)).toBe(true);
    expect(passesMeetAiOperatorControls(WS, env)).toBe(false);
  });

  it('denylist matches case and separators', () => {
    const env = {
      ...allow(),
      MEET_AI_DISABLED_WORKSPACE_IDS: ` ${WS.toUpperCase()}\n`,
    };
    expect(passesMeetAiOperatorControls(WS, env)).toBe(false);
    expect(passesMeetAiOperatorControls(OTHER, env)).toBe(true);
  });

  it.each(['*', 'garbage', `${OTHER},garbage`, 1, true, null])(
    'malformed denylist %j denies every workspace',
    (denied) => {
      expect(
        passesMeetAiOperatorControls(WS, {
          ...allow(),
          MEET_AI_DISABLED_WORKSPACE_IDS: denied,
        })
      ).toBe(false);
    }
  );

  it.each([undefined, '', ' ', '*', `${EC},garbage`, null, [EC]])(
    'denies workspaces with unusable protected config %j',
    (value) => {
      expect(
        passesMeetAiOperatorControls(WS, {
          ...allow(),
          MEET_AI_PROTECTED_WORKSPACE_IDS: value,
        })
      ).toBe(false);
    }
  );
  it('ignores inherited control bindings', () => {
    expect(passesMeetAiOperatorControls(WS, Object.create(allow()))).toBe(
      false
    );
    const env = Object.assign(
      Object.create({ MEET_AI_DISABLED: 'true' }),
      allow()
    );
    expect(passesMeetAiOperatorControls(WS, env)).toBe(true);
  });

  it('logs each misconfiguration once per isolate without workspace ids', () => {
    for (let i = 0; i < 3; i++)
      passesMeetAiOperatorControls(WS, {
        ...allow(),
        MEET_AI_DISABLED_WORKSPACE_IDS: `invalid,${WS}`,
      });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain(WS);
  });
});
