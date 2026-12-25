/** A UTC time as release files write it, or undefined for anything else. */
export const readPublishedAt = (value: unknown) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) &&
  !Number.isNaN(Date.parse(value))
    ? value
    : undefined;
