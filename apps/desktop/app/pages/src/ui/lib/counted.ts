import type { MessageKey } from '../i18n/en';

type Counted = { [Key in MessageKey]: `${Key}One` extends MessageKey ? Key : never }[MessageKey];

/** The text for this many: one record, two records. Its singular has the same key with "One" at the end. */
export const counted = (key: Counted, n: number): MessageKey => (n === 1 ? `${key}One` : key);
