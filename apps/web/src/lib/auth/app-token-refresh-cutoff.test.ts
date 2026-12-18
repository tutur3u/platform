import { describe, expect, it } from 'vitest';
import {
  APP_TOKEN_REFRESH_NOT_BEFORE_ENV,
  isIssuedBeforeCutoff,
  readRefreshCutoff,
} from './app-token-refresh-cutoff';

const at = (value?: string) => ({ [APP_TOKEN_REFRESH_NOT_BEFORE_ENV]: value });

describe('readRefreshCutoff', () => {
  it('is off when unset or blank', () => {
    expect(readRefreshCutoff({})).toEqual({ kind: 'off' });
    expect(readRefreshCutoff(at(''))).toEqual({ kind: 'off' });
    expect(readRefreshCutoff(at('   '))).toEqual({ kind: 'off' });
  });

  it('reads an ISO UTC time as whole seconds', () => {
    expect(readRefreshCutoff(at('2026-12-19T05:00:00Z'))).toEqual({
      kind: 'on',
      notBeforeSeconds: Date.parse('2026-12-19T05:00:00Z') / 1000,
    });
    expect(readRefreshCutoff(at(' 2026-12-19T05:00:00.999Z '))).toEqual({
      kind: 'on',
      notBeforeSeconds: Date.parse('2026-12-19T05:00:00Z') / 1000,
    });
  });

  it('treats any other form as invalid, never as off', () => {
    for (const value of [
      '1797638400',
      '2026-12-19',
      '2026-12-19T05:00:00+07:00',
      '2026-12-19 05:00:00Z',
      '2026-13-40T99:00:00Z',
      'yes',
    ])
      expect(readRefreshCutoff(at(value))).toEqual({ kind: 'invalid' });
  });
});

describe('isIssuedBeforeCutoff', () => {
  const cutoff = { kind: 'on', notBeforeSeconds: 1_000 } as const;

  it('refuses tokens issued before the cut-off and keeps later ones', () => {
    expect(isIssuedBeforeCutoff({ iat: 999 }, cutoff)).toBe(true);
    expect(isIssuedBeforeCutoff({ iat: 1_000 }, cutoff)).toBe(false);
    expect(isIssuedBeforeCutoff({ iat: 1_001 }, cutoff)).toBe(false);
  });

  it('refuses a token without a usable issue time while on', () => {
    for (const iat of [undefined, '1001', Number.NaN, null])
      expect(isIssuedBeforeCutoff({ iat }, cutoff)).toBe(true);
  });

  it('never refuses while off or invalid (the caller handles invalid)', () => {
    expect(isIssuedBeforeCutoff({ iat: 1 }, { kind: 'off' })).toBe(false);
    expect(isIssuedBeforeCutoff({ iat: 1 }, { kind: 'invalid' })).toBe(false);
  });
});
