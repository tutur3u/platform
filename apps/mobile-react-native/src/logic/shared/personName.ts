import { asNonEmptyTrimmedString } from './json';

/** A person's name, and never an email address in its place. */
export function asPersonName(value: unknown): string | null {
  const name = asNonEmptyTrimmedString(value);
  return name && !/[@\uFF20]/.test(name) ? name : null;
}
