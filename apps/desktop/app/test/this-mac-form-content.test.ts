import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanText } from '../src/main/this-mac/fields.ts';
import { readForm } from '../src/main/this-mac/form-content.ts';

const LONGEST = 1_000_000;
const option = { id: 'o', label: 'Red', value: 'opt_1', image: {} };
const question = {
  id: 'q',
  type: 'single_choice',
  title: 'Which colour?',
  description: 'One only',
  required: true,
  settings: {},
  options: [option],
};
const section = {
  id: 's',
  title: 'About you',
  description: '',
  questions: [question],
};
const form = {
  description: 'A short one',
  status: 'draft',
  accessMode: 'anonymous',
  theme: {},
  settings: {},
  seo: {},
  sections: [section],
  logicRules: [],
};
const read = (more: object = {}, beside: object = {}) =>
  readForm(
    { format: 1, form: { ...form, ...more }, ...beside },
    LONGEST,
    cleanText
  );

test('a form is kept whole, and the search gets its words', () => {
  const { content, text } = read();
  assert.deepEqual(JSON.parse(content), { format: 1, form });
  assert.equal(text, 'A short one\nAbout you\nWhich colour?\nOne only\nRed');
  assert.deepEqual(readForm(content, LONGEST, cleanText), { content, text });
});

test('an unfinished form is a form', () => {
  read({ sections: [{ ...section, title: '', questions: [] }] });
  read({
    sections: [
      { ...section, questions: [{ ...question, title: '', options: [] }] },
    ],
  });
});

test('texts are cleaned', () => {
  const { content } = read({ description: 'a\u0000b\r\nc' });
  assert.equal(JSON.parse(content).form.description, 'ab\nc');
});

test('answers have no place in it', () => {
  assert.throws(() => read({}, { answers: {} }), /beside the form/);
  for (const name of ['answers', 'responses', 'submissions', 'title'])
    assert.throws(() => read({ [name]: {} }), /no form has/);
});

test('what is no draft of this format is refused', () => {
  assert.throws(() => read({ status: 'published' }), /no draft/);
  assert.throws(() => read({}, { format: 2 }), /another format/);
  assert.throws(() => read({ sections: [] }), /no section/);
  assert.throws(() => read({ sections: [{ ...section, questions: {} }] }));
  assert.throws(() =>
    read({ sections: [{ ...section, questions: [{ ...question, title: 1 }] }] })
  );
  for (const given of [null, undefined, 1, [], 'null', '{', {}])
    assert.throws(() => readForm(given, LONGEST, cleanText));
});

test('too long or too deep is refused', () => {
  assert.throws(() => read({ description: 'x'.repeat(LONGEST) }), /too long/);
  let deep: object = {};
  for (let n = 0; n < 30; n++) deep = { deep };
  assert.throws(() => read({ theme: deep }), /too deep/);
});
