import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, generateWorkspaceKey } from '../index';
import {
  clampWorkspaceCalendarPlaintextForEncryptedStorage,
  sanitizeWorkspaceCalendarEventFields,
  WORKSPACE_CALENDAR_EVENT_LIMITS,
} from '../event-text-limits';

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe('event text that is stored encrypted', () => {
  it.each([
    ['722 bytes', 'a'.repeat(722), 722],
    ['723 bytes', 'a'.repeat(723), 722],
    ['720 bytes of Vietnamese', 'ế'.repeat(240), 720],
    ['723 bytes of Vietnamese', 'ế'.repeat(241), 720],
    ['a mix that ends inside a letter', `${'ế'.repeat(240)}abế`, 722],
  ])('fits a location of %s', (_name, location, storedBytes) => {
    const key = generateWorkspaceKey();
    const kept = clampWorkspaceCalendarPlaintextForEncryptedStorage({
      location,
    }).location;
    expect(bytes(kept)).toBe(storedBytes);
    expect(location.startsWith(kept)).toBe(true);
    const stored = encryptField(kept, key);
    expect(stored.length).toBeLessThanOrEqual(
      WORKSPACE_CALENDAR_EVENT_LIMITS.location
    );
    expect(decryptField(stored, key)).toBe(kept);
  });
});

describe('event text that is stored readable', () => {
  it('does not cut an emoji in half', () => {
    const { title } = sanitizeWorkspaceCalendarEventFields({
      title: '🎯'.repeat(200),
    });
    expect(title).toBe('🎯'.repeat(127));
  });

  it('shortens a long location', () => {
    expect(
      sanitizeWorkspaceCalendarEventFields({ location: 'ế'.repeat(1_200) })
        .location
    ).toBe('ế'.repeat(WORKSPACE_CALENDAR_EVENT_LIMITS.location));
  });
});

it.each([
  sanitizeWorkspaceCalendarEventFields,
  clampWorkspaceCalendarPlaintextForEncryptedStorage,
])('leaves missing and empty fields as they are', (limit) => {
  expect(Object.keys(limit({ title: 'Planning' }))).toEqual(['title']);
  expect(Object.keys(limit({ location: 'Room 1' }))).toEqual(['location']);
  expect(limit({ description: null, location: null })).toStrictEqual({
    description: null,
    location: null,
  });
});
