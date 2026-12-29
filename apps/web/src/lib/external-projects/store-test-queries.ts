import { vi } from 'vitest';
export function emptyRefs() {
  const q = { eq: () => q, limit: () => ({ data: [], error: null }) };
  return q;
}
export function createEqChain<T>(result: T) {
  return {
    eq: vi.fn(() => ({
      eq: vi.fn(() => Promise.resolve(result)),
      in: vi.fn(() => Promise.resolve(result)),
    })),
    in: vi.fn(() => Promise.resolve(result)),
  };
}

export function createMaybeSingleEqChain<T>(result: T) {
  return {
    eq: vi.fn(() => ({
      eq: vi.fn(() => ({
        maybeSingle: vi.fn(() => Promise.resolve(result)),
      })),
    })),
  };
}
