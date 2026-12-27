import type { ContactFields } from './fields.ts';

const first = (text: string) => text.trim().split('\n', 1)[0] ?? '';

/**
 * What a person is called where only a row shows, and the line after that.
 * Without a name, it is the company, else the first number or address.
 */
export function contactLines({
  name,
  company,
  phones,
  emails,
}: Pick<ContactFields, 'name' | 'company' | 'phones' | 'emails'>) {
  const all = [name, company, phones, emails].map(first).filter(Boolean);
  return { name: all[0] ?? '', line: all[1] ?? '' };
}
