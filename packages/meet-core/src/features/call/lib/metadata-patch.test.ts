import { describe, expect, it } from 'vitest';
import { isReservedMetadataKey, mergeMetadataPatch } from './metadata-patch';

// JSON.parse defines `__proto__` as an own key, the way a request body does;
// an object literal would set the prototype instead.
const body = (json: string) => JSON.parse(json) as Record<string, unknown>;

describe('mergeMetadataPatch', () => {
  it('sets normal keys and removes keys patched to null', () => {
    expect(
      mergeMetadataPatch(
        { position: 3, progress: { known: 1 }, title: 'Deck' },
        { position: 0, progress: null, archived: true }
      )
    ).toEqual({ position: 0, title: 'Deck', archived: true });
  });

  it('leaves the stored metadata untouched', () => {
    const stored = { position: 3 };
    mergeMetadataPatch(stored, { position: 0, extra: 1 });
    expect(stored).toEqual({ position: 3 });
  });

  it.each([
    '{"__proto__":{"polluted":true}}',
    '{"constructor":{"prototype":{"polluted":true}}}',
    '{"prototype":{"polluted":true}}',
  ])('ignores prototype keys in %s', (json) => {
    const merged = mergeMetadataPatch({ position: 1 }, body(json));
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged).toEqual({ position: 1 });
    expect(Object.keys(merged)).toEqual(['position']);
    expect((merged as { polluted?: unknown }).polluted).toBeUndefined();
    expect(merged.constructor).toBe(Object);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('cannot delete through a null-valued prototype key', () => {
    const merged = mergeMetadataPatch(
      { position: 1 },
      body('{"__proto__":null,"constructor":null,"prototype":null}')
    );
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged.constructor).toBe(Object);
    expect(merged).toEqual({ position: 1 });
  });
});

describe('isReservedMetadataKey', () => {
  it('flags only the prototype-reaching keys', () => {
    expect(
      ['__proto__', 'constructor', 'prototype'].every(isReservedMetadataKey)
    ).toBe(true);
    expect(
      ['proto', 'position', 'Constructor', ''].some(isReservedMetadataKey)
    ).toBe(false);
  });
});
