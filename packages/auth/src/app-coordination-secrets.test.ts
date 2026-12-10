import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  resolveCoordinationSecrets,
  verifyWithAcceptedSecrets,
} from './app-coordination-secrets';

const current = randomBytes(32).toString('hex');
const next = randomBytes(32).toString('hex');
const env = (extra: Record<string, string | undefined> = {}) => ({
  TUTURUUU_APP_COORDINATION_SECRET: current,
  ...extra,
});

describe('coordination secret resolution', () => {
  it('keeps the current secret as the only secret when no new name is set', () => {
    expect(resolveCoordinationSecrets(env())).toEqual({
      accepted: [current],
      signing: current,
    });
    expect(
      resolveCoordinationSecrets(
        env({
          APP_COORDINATION_TOKEN_SIGNER: 'current',
          APP_COORDINATION_TOKEN_NEXT_SECRET: '  ',
        })
      )
    ).toEqual({ accepted: [current], signing: current });
  });

  it('accepts the slot after the current secret and never signs with it by default', () => {
    expect(
      resolveCoordinationSecrets(
        env({ APP_COORDINATION_TOKEN_NEXT_SECRET: next })
      )
    ).toEqual({ accepted: [current, next], signing: current });
  });

  it('signs with the slot only for the literal signer next and still accepts the current secret', () => {
    expect(
      resolveCoordinationSecrets(
        env({
          APP_COORDINATION_TOKEN_NEXT_SECRET: next,
          APP_COORDINATION_TOKEN_SIGNER: 'next',
        })
      )
    ).toEqual({ accepted: [next, current], signing: next });
  });

  it('does not duplicate a slot equal to the current secret', () => {
    expect(
      resolveCoordinationSecrets(
        env({
          APP_COORDINATION_TOKEN_NEXT_SECRET: current,
          APP_COORDINATION_TOKEN_SIGNER: 'next',
        })
      )
    ).toEqual({ accepted: [current], signing: current });
  });

  it('fails closed without a current secret', () => {
    expect(resolveCoordinationSecrets({})).toBeNull();
    expect(
      resolveCoordinationSecrets({
        TUTURUUU_APP_COORDINATION_SECRET: ' ',
        APP_COORDINATION_TOKEN_NEXT_SECRET: next,
        APP_COORDINATION_TOKEN_SIGNER: 'next',
      })
    ).toBeNull();
  });

  it('fails closed for signer=next with an empty slot', () => {
    for (const slot of [undefined, '', '   ']) {
      expect(
        resolveCoordinationSecrets(
          env({
            APP_COORDINATION_TOKEN_NEXT_SECRET: slot,
            APP_COORDINATION_TOKEN_SIGNER: 'next',
          })
        )
      ).toBeNull();
    }
  });

  it('fails closed for an unknown signer value', () => {
    for (const signer of ['previous', 'nxt', 'both', '1']) {
      expect(
        resolveCoordinationSecrets(
          env({
            APP_COORDINATION_TOKEN_NEXT_SECRET: next,
            APP_COORDINATION_TOKEN_SIGNER: signer,
          })
        )
      ).toBeNull();
    }
  });

  it('refuses a signer that is not exactly current or next, without normalizing it', () => {
    for (const signer of [
      'NEXT',
      'Next',
      ' next',
      'next ',
      ' Next ',
      'next\n',
      'current ',
      'CURRENT',
      ' ',
      '\t',
    ]) {
      expect(
        resolveCoordinationSecrets(
          env({
            APP_COORDINATION_TOKEN_NEXT_SECRET: next,
            APP_COORDINATION_TOKEN_SIGNER: signer,
          })
        )
      ).toBeNull();
    }
  });

  it('treats an unset or empty signer as current', () => {
    for (const signer of [undefined, '']) {
      expect(
        resolveCoordinationSecrets(
          env({
            APP_COORDINATION_TOKEN_NEXT_SECRET: next,
            APP_COORDINATION_TOKEN_SIGNER: signer,
          })
        )
      ).toEqual({ accepted: [current, next], signing: current });
    }
  });

  it('accepts a slot of exactly 32 characters', () => {
    const slot = 'y'.repeat(32);
    expect(
      resolveCoordinationSecrets(
        env({ APP_COORDINATION_TOKEN_NEXT_SECRET: slot })
      )
    ).toEqual({ accepted: [current, slot], signing: current });
  });

  it('fails closed for a slot shorter than 32 characters', () => {
    expect(
      resolveCoordinationSecrets(
        env({ APP_COORDINATION_TOKEN_NEXT_SECRET: 'x'.repeat(31) })
      )
    ).toBeNull();
  });
});

describe('verification across accepted secrets', () => {
  it('tries every secret even after one matches', () => {
    const tried: string[] = [];
    const result = verifyWithAcceptedSecrets(
      { accepted: ['a', 'b', 'c'], signing: 'a' },
      (secret) => {
        tried.push(secret);
        return { ok: secret === 'a', secret };
      }
    );

    expect(tried).toEqual(['a', 'b', 'c']);
    expect(result).toEqual({ ok: true, secret: 'a' });
  });

  it('returns a later match and the first failure when nothing matches', () => {
    expect(
      verifyWithAcceptedSecrets(
        { accepted: ['a', 'b'], signing: 'a' },
        (secret) => ({ ok: secret === 'b', secret })
      )
    ).toEqual({ ok: true, secret: 'b' });
    expect(
      verifyWithAcceptedSecrets(
        { accepted: ['a', 'b'], signing: 'a' },
        (secret) => ({ ok: false, secret })
      )
    ).toEqual({ ok: false, secret: 'a' });
  });
});
