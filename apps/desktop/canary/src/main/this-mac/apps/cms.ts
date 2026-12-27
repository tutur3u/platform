/**
 * What a section and a piece of content of the CMS may hold, in the shape of
 * the web app. Everything here is a draft on this Mac. There is no place for a
 * state such as "published", a workspace, an address or the ID of something
 * live, and a field that isn't named here is refused. So nothing that is kept
 * here can point at a website, and none of it can replace something there.
 */
type Given = Record<string, unknown>;
type Clean = (text: string) => string;
export type CmsKind = 'cms-collection' | 'cms-entry';
export type Read = { content: string; text: string };

const SCOPES = ['profile_data', 'metadata'];
const TYPES = [
  'string',
  'markdown',
  'number',
  'boolean',
  'date',
  'datetime',
  'json',
  'string-array',
];
/** The names, labels and hints as long as on the server. */
const LONGEST = { slug: 255, key: 120, label: 160, hint: 500, summary: 10_000 };
const MOST = { fields: 100, options: 100, values: 200, parts: 20_000 };
const DEEPEST = 20;
/** Names that mean something else to JavaScript itself. */
const NEVER = ['__proto__', 'constructor', 'prototype'];

const isObject = (value: unknown): value is Given =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly these names. One more is refused, not dropped. */
function shaped(value: unknown, names: string[]): Given {
  if (!isObject(value)) throw new Error('not built like the CMS');
  if (Object.keys(value).sort().join() !== [...names].sort().join())
    throw new Error('other fields than the CMS has');
  return value;
}

function textOf(value: unknown, longest: number): string {
  if (typeof value !== 'string') throw new Error('not a text');
  if (value.length > longest) throw new Error('too long');
  return value;
}

function yesOrNo(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('not yes or no');
  return value;
}

function oneOf(value: unknown, allowed: string[]): string {
  if (typeof value !== 'string' || !allowed.includes(value))
    throw new Error('not known');
  return value;
}

function keyOf(value: unknown): string {
  const key = textOf(value, LONGEST.key);
  if (!key || /\s/.test(key) || NEVER.includes(key))
    throw new Error('not a name for a field');
  return key;
}

/** One part of a web address, or nothing yet. */
function slugOf(value: unknown): string {
  const slug = textOf(value, LONGEST.slug);
  if (!/^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(slug))
    throw new Error('not a part of an address');
  return slug;
}

function parsed(given: unknown, longest: number, clean: Clean): unknown {
  const json = typeof given === 'string' ? given : JSON.stringify(given);
  if (typeof json !== 'string' || json.length > longest)
    throw new Error('too long');
  return JSON.parse(json, (_name, value) =>
    typeof value === 'string' ? clean(value) : value
  );
}

function kept(root: Given, longest: number, text: string): Read {
  const content = JSON.stringify(root);
  if (content.length > longest) throw new Error('too long');
  return { content, text };
}

function checkField(value: unknown): string {
  const field = shaped(value, [
    'key',
    'label',
    'description',
    'scope',
    'type',
    'required',
    'options',
  ]);
  textOf(field.label, LONGEST.label);
  textOf(field.description, LONGEST.hint);
  oneOf(field.type, TYPES);
  yesOrNo(field.required);
  if (!Array.isArray(field.options) || field.options.length > MOST.options)
    throw new Error('not a list of choices');
  for (const option of field.options) textOf(option, LONGEST.label);
  return `${oneOf(field.scope, SCOPES)}:${keyOf(field.key)}`;
}

/** A section: what its content is called, and which fields it has. */
function readCmsCollection(
  given: unknown,
  longest: number,
  clean: Clean
): Read {
  const root = shaped(parsed(given, longest, clean), [
    'format',
    'slug',
    'type',
    'description',
    'body',
    'fields',
  ]);
  if (root.format !== 1) throw new Error('another format');
  slugOf(root.slug);
  slugOf(root.type);
  yesOrNo(root.body);
  if (!Array.isArray(root.fields) || root.fields.length > MOST.fields)
    throw new Error('not a list of fields');
  const names = root.fields.map(checkField);
  if (new Set(names).size !== names.length)
    throw new Error('a field is there twice');
  return kept(root, longest, textOf(root.description, LONGEST.hint));
}

/** Any JSON, but neither endlessly deep nor endlessly many parts. */
function checkValue(value: unknown, count: { parts: number }, depth = 0) {
  if (depth > DEEPEST || ++count.parts > MOST.parts)
    throw new Error('too much in one field');
  if (Array.isArray(value)) {
    for (const one of value) checkValue(one, count, depth + 1);
  } else if (isObject(value)) {
    for (const [name, one] of Object.entries(value)) {
      if (NEVER.includes(name)) throw new Error('not a name for a field');
      checkValue(one, count, depth + 1);
    }
  }
}

function checkValues(value: unknown) {
  if (!isObject(value)) throw new Error('not the values of fields');
  const names = Object.keys(value);
  if (names.length > MOST.values) throw new Error('too many fields');
  for (const name of names) keyOf(name);
  checkValue(value, { parts: 0 });
}

/** A piece of content: always a draft. The body is Markdown, kept as text. */
function readCmsEntry(given: unknown, longest: number, clean: Clean): Read {
  const root = shaped(parsed(given, longest, clean), [
    'format',
    'slug',
    'subtitle',
    'summary',
    'body',
    'profile_data',
    'metadata',
  ]);
  if (root.format !== 1) throw new Error('another format');
  slugOf(root.slug);
  checkValues(root.profile_data);
  checkValues(root.metadata);
  const text = [
    textOf(root.subtitle, LONGEST.summary),
    textOf(root.summary, LONGEST.summary),
    textOf(root.body, longest),
  ];
  return kept(root, longest, text.filter((one) => one.trim()).join('\n'));
}

/** The content as it is kept, and its plain text for the search. */
export function readCmsContent(
  kind: CmsKind,
  given: unknown,
  longest: number,
  clean: Clean
): Read {
  return kind === 'cms-collection'
    ? readCmsCollection(given, longest, clean)
    : readCmsEntry(given, longest, clean);
}
