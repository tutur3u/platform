/**
 * Shortest stored form of one encrypted character: 12 bytes IV, 1 byte text
 * and 16 bytes tag, written as base64.
 */
const MIN_ENCRYPTED_TEXT_LENGTH = 40;
const BASE64_TEXT = /^[A-Za-z0-9+/]+={0,2}$/u;

/** Whether a text has the form in which encrypted event text is stored. */
export function looksLikeEncryptedText(
  text: string | null | undefined
): boolean {
  return (
    !!text &&
    text.length >= MIN_ENCRYPTED_TEXT_LENGTH &&
    text.length % 4 === 0 &&
    BASE64_TEXT.test(text)
  );
}

type EventText = {
  title?: string | null;
  description?: string | null;
  location?: string | null;
};

/**
 * Whether a stored encrypted event still holds encrypted text after it was
 * decrypted. Decryption returns a field unchanged when the key does not fit.
 */
export function hasUnreadableEventText(
  stored: EventText,
  decrypted: EventText
): boolean {
  return (['title', 'description', 'location'] as const).some((field) => {
    const text = stored[field];
    return text === decrypted[field] && looksLikeEncryptedText(text);
  });
}
