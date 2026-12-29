const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const DOCUMENTS = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'];

/** Whether the bytes hold these signs at this place. */
const has = (bytes: Uint8Array, signs: string, at = 0) =>
  [...signs].every((sign, index) => bytes[at + index] === sign.charCodeAt(0));

const isPicture = (bytes: Uint8Array) =>
  has(bytes, '\x89PNG\r\n\x1a\n') ||
  has(bytes, '\xff\xd8\xff') ||
  has(bytes, 'GIF87a') ||
  has(bytes, 'GIF89a') ||
  (has(bytes, 'RIFF') && has(bytes, 'WEBP', 8));

/** What the engine takes for sound or film, whatever the file is called. */
const isMedia = (bytes: Uint8Array) =>
  (has(bytes, 'RIFF') && has(bytes, 'WAVE', 8)) ||
  has(bytes, 'fLaC') ||
  has(bytes, 'OggS') ||
  has(bytes, 'ftyp', 4) ||
  has(bytes, '\x1a\x45\xdf\xa3') ||
  has(bytes, 'ID3');

/**
 * Whether a file holds what its ending says. The engine goes by the first bytes,
 * so by its name alone a film could come in as a text.
 */
export function isWhatItSays(ending: string, bytes: Uint8Array): boolean {
  // One picture under the ending of another is common, and is a picture.
  if (PICTURES.includes(ending)) return isPicture(bytes);
  if (isPicture(bytes) || isMedia(bytes)) return false;
  const isPdf = has(bytes, '%PDF-');
  if (ending === 'pdf') return isPdf;
  const isPacked = has(bytes, 'PK\x03\x04');
  if (DOCUMENTS.includes(ending)) return isPacked;
  if (ending === 'rtf') return has(bytes, '{\\rtf');
  // No text has this sign, but a program does.
  return !isPdf && !isPacked && !bytes.subarray(0, 8_192).includes(0);
}
