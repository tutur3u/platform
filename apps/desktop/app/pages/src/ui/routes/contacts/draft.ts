/** What the app keeps of a contact, as `this-mac/fields.ts` names it. */
export interface ContactFields {
  name: string;
  company: string;
  /** One on each line. */ phones: string;
  emails: string;
  /** 1990-05-04, or --05-04 when the year is not known. */ birthday:
    | string
    | null;
  address: string;
  note: string;
}
export interface Contact extends ContactFields {
  id: string;
  changed_at: number;
  /** Not null when it is in the trash. */ deleted_at: number | null;
}
/** A row of the list: what the person is called, and one line about them. */
export interface Row {
  id: string;
  name: string;
  line: string;
}

export const EMPTY: ContactFields = {
  name: '',
  company: '',
  phones: '',
  emails: '',
  birthday: null,
  address: '',
  note: '',
};
export const NAMES = Object.keys(EMPTY) as (keyof ContactFields)[];

export const fieldsOf = (contact?: Contact): ContactFields =>
  contact
    ? (Object.fromEntries(
        NAMES.map((name) => [name, contact[name]])
      ) as unknown as ContactFields)
    : EMPTY;

/** Only what is different, so nothing else is written again. */
export const changes = (
  saved: ContactFields,
  draft: ContactFields
): Partial<ContactFields> =>
  Object.fromEntries(
    NAMES.filter((name) => saved[name] !== draft[name]).map((name) => [
      name,
      draft[name],
    ])
  );
export const isChanged = (saved: ContactFields, draft: ContactFields) =>
  NAMES.some((name) => saved[name] !== draft[name]);

/** The app refuses a contact by which nobody can be recognised. */
export const isSomebody = ({ name, company, phones, emails }: ContactFields) =>
  `${name}${company}${phones}${emails}`.trim() !== '';
export const isBlank = (draft: ContactFields) =>
  !isSomebody(draft) &&
  !draft.birthday &&
  !`${draft.address}${draft.note}`.trim();

/** What the heading says before a name is typed. */
export const calledOf = ({ name, company, phones, emails }: ContactFields) =>
  [name, company, phones, emails]
    .map((text) => text.trim().split('\n', 1)[0])
    .find(Boolean) ?? '';

/** Two letters for the round mark. A number or an address has none. */
export function initials(name: string) {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word));
  const [first] = words;
  if (!first || name.includes('@')) return '';
  const last = words.length > 1 ? words[words.length - 1]! : '';
  return [first, last]
    .map((word) => [...word.normalize('NFC')][0] ?? '')
    .join('')
    .toLocaleUpperCase('vi');
}
