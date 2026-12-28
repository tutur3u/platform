import assert from 'node:assert/strict';
import test from 'node:test';
import { readCmsContent } from '../src/main/this-mac/apps/cms.ts';

type Clean = (text: string) => string;
const readCmsCollection = (given: unknown, longest: number, clean: Clean) =>
  readCmsContent('cms-collection', given, longest, clean);
const readCmsEntry = (given: unknown, longest: number, clean: Clean) =>
  readCmsContent('cms-entry', given, longest, clean);

const LONGEST = 1_000_000;
const same = (text: string) => text;
const field = {
  key: 'author',
  label: 'Author',
  description: '',
  scope: 'profile_data',
  type: 'string',
  required: false,
  options: [],
};
const section = {
  format: 1,
  slug: 'blog-posts',
  type: 'blog-posts',
  description: 'Invented posts',
  body: true,
  fields: [field],
};
const entry = {
  format: 1,
  slug: 'moon-tea',
  subtitle: 'A tea from nowhere',
  summary: 'An invented tea.',
  body: '# Moon tea\n\n<script>alert(1)</script>',
  profile_data: { author: 'Nobody', tags: ['tea', 'moon'], price: 1.5 },
  metadata: { seoDescription: null },
};
const readSection = (change: object = {}) =>
  readCmsCollection({ ...section, ...change }, LONGEST, same);
const readEntry = (change: object = {}) =>
  readCmsEntry({ ...entry, ...change }, LONGEST, same);

test('what the page sends is kept as it is, and read again the same', () => {
  const first = readSection();
  assert.deepEqual(JSON.parse(first.content), section);
  assert.equal(first.text, 'Invented posts');
  assert.deepEqual(readCmsCollection(first.content, LONGEST, same), first);
  const second = readEntry();
  // Text stays text: also a script is only words here.
  assert.deepEqual(JSON.parse(second.content), entry);
  assert.equal(
    second.text,
    `A tea from nowhere\nAn invented tea.\n${entry.body}`
  );
  assert.deepEqual(readCmsEntry(second.content, LONGEST, same), second);
});

test('an unfinished draft may be kept', () => {
  const empty = {
    ...entry,
    slug: '',
    subtitle: '',
    summary: '',
    body: '',
    profile_data: {},
    metadata: {},
  };
  assert.equal(readCmsEntry(empty, LONGEST, same).text, '');
});

test('a draft has no place for anything live', () => {
  for (const name of [
    'id',
    'status',
    'published_at',
    'scheduled_for',
    'ws_id',
    'workspace',
    'entry_id',
    'stable_source_id',
    'canonical_id',
    'url',
  ]) {
    assert.throws(() => readEntry({ [name]: 'x' }), /other fields/, name);
    assert.throws(() => readSection({ [name]: 'x' }), /other fields/, name);
    assert.throws(
      () => readSection({ fields: [{ ...field, [name]: 'x' }] }),
      /other fields/,
      name
    );
  }
});

test('a missing field, a wrong kind or another format is refused', () => {
  for (const read of [readSection, readEntry]) {
    assert.throws(() => read({ format: 2 }), /another format/);
    assert.throws(() => read({ slug: undefined }), /other fields/);
    assert.throws(() => read({ slug: 7 }), /not a text/);
  }
  assert.throws(() => readSection({ body: 1 }), /not yes or no/);
  assert.throws(() => readSection({ fields: {} }), /not a list of fields/);
  assert.throws(() => readEntry({ body: { markdown: '' } }), /not a text/);
  assert.throws(() => readEntry({ profile_data: [] }), /not the values/);
  for (const wrong of [null, [], 'null', '[]', '7'])
    assert.throws(() => readCmsEntry(wrong, LONGEST, same), /not built/);
  assert.throws(() => readCmsEntry('{', LONGEST, same));
});

test('an address holds small letters, digits and single hyphens', () => {
  for (const slug of ['a', '2026', 'moon-tea-2'])
    assert.equal(JSON.parse(readEntry({ slug }).content).slug, slug);
  for (const slug of [
    'Moon',
    'moon tea',
    '../moon',
    '-moon',
    'moon--tea',
    'moon-',
    'trà',
    'moon\n',
    'javascript:x',
  ])
    assert.throws(() => readEntry({ slug }), /part of an address/, slug);
});

test('the fields of a section are known, named once and not too many', () => {
  const wrong = (change: object) => () =>
    readSection({ fields: [{ ...field, ...change }] });
  assert.throws(wrong({ type: 'html' }), /not known/);
  assert.throws(wrong({ scope: 'secrets' }), /not known/);
  assert.throws(wrong({ key: 'two words' }), /name for a field/);
  assert.throws(wrong({ key: '' }), /name for a field/);
  assert.throws(wrong({ key: 'constructor' }), /name for a field/);
  assert.throws(wrong({ options: [7] }), /not a text/);
  assert.throws(() => readSection({ fields: [field, field] }), /twice/);
  // The same name in the other place is another field, as on the web.
  readSection({ fields: [field, { ...field, scope: 'metadata' }] });
  const many = Array.from({ length: 101 }, (_, at) => ({
    ...field,
    key: `key${at}`,
  }));
  readSection({ fields: many.slice(1) });
  assert.throws(() => readSection({ fields: many }), /not a list of fields/);
});

test('values are any JSON within limits, and never a name of JavaScript', () => {
  let deep: unknown = 'here';
  for (let level = 0; level < 30; level++) deep = [deep];
  assert.throws(() => readEntry({ metadata: { deep } }), /too much/);
  const wide = Array.from({ length: 20_001 }, () => 0);
  assert.throws(() => readEntry({ metadata: { wide } }), /too much/);
  const json = JSON.stringify(entry);
  for (const metadata of [
    '{"__proto__":{"a":1}}',
    '{"a":{"__proto__":{"b":1}}}',
    '{"a":[{"constructor":1}]}',
  ]) {
    const text = json.replace('{"seoDescription":null}', metadata);
    assert.notEqual(text, json);
    assert.throws(() => readCmsEntry(text, LONGEST, same), /name for a field/);
  }
});

test('the limit counts before and after, and each text is repaired', () => {
  const { length } = JSON.stringify(entry);
  readCmsEntry(entry, length, same);
  assert.throws(() => readCmsEntry(entry, length - 1, same), /too long/);
  const longer = (text: string) => `${text}!`;
  assert.throws(
    () => readCmsEntry({ ...entry, slug: '' }, length, (text) => text + text),
    /too long|address/
  );
  const { content } = readCmsEntry(entry, LONGEST, (text) =>
    text === 'Nobody' ? longer(text) : text
  );
  assert.equal(JSON.parse(content).profile_data.author, 'Nobody!');
});
