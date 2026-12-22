import { describe, expect, it } from 'vitest';
import {
  decryptCalendarEventFields,
  encryptCalendarEventFields,
  encryptField,
  generateWorkspaceKey,
} from '../encryption-service';
import { hasUnreadableEventText, looksLikeEncryptedText } from '../stored-text';

const fields = { title: 'A', description: 'Agenda', location: 'Room 1' };

describe('stored event text', () => {
  it('recognizes encrypted text of any length', () => {
    const key = generateWorkspaceKey();
    for (const text of ['A', 'Planning', 'Họp nhóm', 'x'.repeat(500)])
      expect(looksLikeEncryptedText(encryptField(text, key))).toBe(true);
  });

  it.each([
    '',
    null,
    undefined,
    'Planning',
    'A longer readable title with several ordinary words',
    'https://meet.example.test/a-long-link-to-a-meeting-room',
  ])('does not take %j for encrypted text', (text) => {
    expect(looksLikeEncryptedText(text)).toBe(false);
  });

  it('accepts text decrypted with the right key', () => {
    const key = generateWorkspaceKey();
    const stored = encryptCalendarEventFields(fields, key);
    expect(
      hasUnreadableEventText(stored, decryptCalendarEventFields(stored, key))
    ).toBe(false);
  });

  it('reports text the key does not fit', () => {
    const stored = encryptCalendarEventFields(fields, generateWorkspaceKey());
    expect(
      hasUnreadableEventText(
        stored,
        decryptCalendarEventFields(stored, generateWorkspaceKey())
      )
    ).toBe(true);
  });

  it('accepts readable text in an event that is marked as encrypted', () => {
    expect(hasUnreadableEventText(fields, fields)).toBe(false);
  });
});
