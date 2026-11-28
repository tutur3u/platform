import { describe, expect, it } from 'vitest';
import { validateUpskiiQaProof } from './qa-proof-contract';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const tuple = {
  operationId: uuid(1),
  classId: uuid(2),
  tuturuuuUserId: uuid(3),
  upskiiUserId: uuid(4),
  linkId: uuid(5),
};
const now = Date.parse('2026-11-28T10:00:00Z');
const proof = { ...tuple, expiresAt: new Date(now + 60_000).toISOString() };

describe('QA live class proof response', () => {
  it('bounds the grant by both identity expiries', () => {
    expect(validateUpskiiQaProof(proof, tuple, now + 20_000, now)).toBe(
      now + 20_000
    );
    expect(validateUpskiiQaProof(proof, tuple, now + 90_000, now)).toBe(
      now + 60_000
    );
  });

  it.each(Object.keys(tuple))(
    'rejects a response for a different %s',
    (field) => {
      expect(
        validateUpskiiQaProof(
          { ...proof, [field]: uuid(6) },
          tuple,
          now + 90_000,
          now
        )
      ).toBeNull();
    }
  );

  it('rejects either expired identity', () => {
    expect(validateUpskiiQaProof(proof, tuple, now, now)).toBeNull();
    expect(
      validateUpskiiQaProof(proof, tuple, now + 90_000, now + 60_000)
    ).toBeNull();
  });
});
