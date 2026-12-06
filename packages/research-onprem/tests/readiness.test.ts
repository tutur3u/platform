import { describe, expect, test } from 'vitest';
import {
  missingRealDataCapabilities,
  realDataAllowed,
  realDataCapabilities,
  realDataReadiness,
  realDataRefusal,
  type RealDataCapability,
} from '../src';

const names: Record<RealDataCapability, string> = {
  originAccess: 'origin Access',
  erasure: 'on-prem erasure',
  ingestReadRace: 'O_NOFOLLOW',
};

describe('real-data readiness', () => {
  test('ships with every capability missing', () => {
    expect(realDataCapabilities).toEqual([
      'originAccess',
      'erasure',
      'ingestReadRace',
    ]);
    expect(realDataReadiness).toEqual({
      originAccess: false,
      erasure: false,
      ingestReadRace: false,
    });
    expect(Object.isFrozen(realDataReadiness)).toBe(true);
    expect(realDataAllowed()).toBe(false);
    expect(missingRealDataCapabilities()).toEqual([...realDataCapabilities]);
  });

  // Hypothetical records exercise the evaluator only; the shipped record above
  // stays all false.
  test('the refusal holds whenever any one capability is missing, and names all three', () => {
    for (const missing of realDataCapabilities) {
      const readiness = Object.fromEntries(
        realDataCapabilities.map((name) => [name, name !== missing])
      ) as Record<RealDataCapability, boolean>;
      expect(realDataAllowed(readiness), missing).toBe(false);
      expect(missingRealDataCapabilities(readiness), missing).toEqual([
        missing,
      ]);
      const refusal = realDataRefusal(readiness);
      for (const name of Object.values(names))
        expect(refusal, missing).toContain(name);
      expect(refusal.slice(refusal.indexOf('Missing:')), missing).toContain(
        names[missing]
      );
    }
    for (const value of [undefined, null, 'true', 1])
      expect(
        realDataAllowed({
          originAccess: true,
          erasure: true,
          ingestReadRace: value as never,
        })
      ).toBe(false);
  });
});
