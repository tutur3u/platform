import { unfinished } from '../../lib/date-input';

/** The shapes the app keeps, as `this-mac/apps/cms.ts` names and checks them. */
export type FieldType =
  | 'string'
  | 'markdown'
  | 'number'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'json'
  | 'string-array';
export type Scope = 'profile_data' | 'metadata';
export interface CmsField {
  key: string;
  label: string;
  description: string;
  scope: Scope;
  type: FieldType;
  required: boolean;
  options: string[];
}
export interface SectionContent {
  format: 1;
  slug: string;
  type: string;
  description: string;
  /** Whether its content has a main body. */ body: boolean;
  fields: CmsField[];
}
export type Values = Record<string, unknown>;
export interface EntryContent {
  format: 1;
  slug: string;
  subtitle: string;
  summary: string;
  /** Markdown, as text. */ body: string;
  profile_data: Values;
  metadata: Values;
}

/** What is typed, before and after it is saved. */
export interface Draft<Content> {
  title: string;
  content: Content;
}
/** One entry as the app answers it. */
export interface Kept<Content> extends Draft<Content> {
  id: string;
  parent: string | null;
  changed_at: number;
}
export interface Row {
  id: string;
  title: string;
  line: string;
  parent: string | null;
  changed_at: number;
}

export const LONGEST = {
  title: 255,
  slug: 255,
  hint: 500,
  summary: 10_000,
  body: 500_000,
};

export const emptyEntry = (): Draft<EntryContent> => ({
  title: '',
  content: {
    format: 1,
    slug: '',
    subtitle: '',
    summary: '',
    body: '',
    profile_data: {},
    metadata: {},
  },
});

/** A part of a web address made from a title. "Trà đá!" becomes "tra-da". */
export const slugFrom = (title: string) =>
  title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '');
/** While somebody types, one hyphen may stand at the end. */
export const slugTyped = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '');

/** What goes to the app: an address without the hyphen that was still being typed. */
export function tidy<Content extends { slug: string }>({
  title,
  content,
}: Draft<Content>): Draft<Content> {
  return {
    title,
    content: { ...content, slug: content.slug.replace(/-+$/, '') },
  };
}
/** A new title brings its address along, until somebody writes an address of their own. */
export function retitled<Content extends { slug: string }>(
  draft: Draft<Content>,
  title: string
): Draft<Content> {
  const own = draft.content.slug !== slugFrom(draft.title);
  return {
    title,
    content: own ? draft.content : { ...draft.content, slug: slugFrom(title) },
  };
}

export const isSame = (one: object, other: object) =>
  JSON.stringify(one) === JSON.stringify(other);
export const isBlank = (draft: Draft<EntryContent>) =>
  isSame(draft, emptyEntry());

/** A field without a value is not kept at all. */
export function withValue(
  content: EntryContent,
  { scope, key }: Pick<CmsField, 'scope' | 'key'>,
  value: unknown
): EntryContent {
  const { [key]: _before, ...rest } = content[scope];
  const nothing =
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && !value.length);
  return {
    ...content,
    [scope]: nothing ? rest : { ...content[scope], [key]: value },
  };
}
/** Only what the content itself has, never something from JavaScript. */
export const valueOf = (
  content: EntryContent,
  { scope, key }: Pick<CmsField, 'scope' | 'key'>
): unknown =>
  Object.hasOwn(content[scope], key) ? content[scope][key] : undefined;

/**
 * A number as somebody types it, with a point or a comma before the decimals. Null for what is no number, has too many
 * digits to be kept exactly, or can be read in two ways: "150.000" is 150 for some and 150,000 for others.
 */
export function numberFrom(typed: string): number | null {
  const [, sign = '', whole = '', part = ''] =
    /^([+-]?)(\d+)(?:[.,](\d*))?$/.exec(typed.trim()) ?? [];
  if (!whole || (whole + part).replace(/^0+/, '').length > 15) return null;
  if (part.length === 3 && whole.length <= 3 && !/^0+$/.test(whole))
    return null;
  return Number(`${sign}${whole}.${part || '0'}`);
}

/**
 * One number field while somebody types in it. "150.000" is clear up to its last key, so what is refused puts back the
 * value from before this typing, and not its own first digits.
 */
export function numberTyping(value: unknown) {
  let before = value;
  let last = value;
  return {
    /** The value that it had when this typing began. */
    before: () => before,
    type(text: string): { value: unknown; wrong: boolean } {
      const next = text.trim() ? numberFrom(text) : undefined;
      last = next === null ? before : next;
      return { value: last, wrong: next === null };
    },
    /** The field was left. What is typed later begins from the value it has now. */
    leave() {
      before = last;
    },
  };
}

/**
 * Whether a date or a time is typed only in part. Then the kept one stays, and nobody reads "Saved". What is kept
 * already counts as whole, whatever it is, and so does an empty field.
 */
export const isHalfTyped = (
  text: string,
  kept: string,
  read: (text: string) => string | null
) => text !== kept && (unfinished(text) || read(text) === null);
/** A day and a time as the two fields can show them. Anything else, such as one with a time zone, is shown as text. */
export const isDayAndTime = (text: string) =>
  /^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/.test(text);

/** A value as words, for the preview. */
export function wordsOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value) && value.every((one) => typeof one !== 'object'))
    return value.join(', ');
  return typeof value === 'object'
    ? JSON.stringify(value, null, 2)
    : String(value);
}

const has = (value: unknown): boolean =>
  typeof value === 'string'
    ? value.trim() !== ''
    : Array.isArray(value)
      ? value.some(has)
      : value && typeof value === 'object'
        ? Object.values(value).some(has)
        : value !== null && value !== undefined && value !== false;

export type Check = {
  id: 'title' | 'slug' | 'content' | 'fields';
  done: boolean;
};
/** The same essentials as on the web, and the fields that a section asks for. They never stop the writing. */
export function readiness(
  { title, content }: Draft<EntryContent>,
  fields: CmsField[]
): Check[] {
  const required = fields.filter((field) => field.required);
  const checks: Check[] = [
    { id: 'title', done: has(title) },
    { id: 'slug', done: has(content.slug) },
    {
      id: 'content',
      done: [
        content.summary,
        content.body,
        content.profile_data,
        content.metadata,
      ].some(has),
    },
  ];
  if (required.length)
    checks.push({
      id: 'fields',
      done: required.every((field) => has(valueOf(content, field))),
    });
  return checks;
}
