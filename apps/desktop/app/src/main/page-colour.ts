/** The colour comes from the page, so accept three bytes and nothing else. */
export function cssColour(value: unknown): string | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const bytes = value.every(
    (part) => Number.isInteger(part) && part >= 0 && part <= 255
  );
  return bytes
    ? `#${value.map((part) => part.toString(16).padStart(2, '0')).join('')}`
    : null;
}
