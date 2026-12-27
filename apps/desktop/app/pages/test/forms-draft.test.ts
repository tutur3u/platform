import { describe, expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/forms';
import * as d from '../src/ui/routes/forms/draft';
import { QUESTIONS } from '../src/ui/routes/forms/kinds';
import { formExportEnvelopeSchema } from '../src/ui/routes/forms/web/schema';
import { isFormatted, linesOf, plain } from '../src/ui/routes/forms/words';
import { full, words } from './forms-help';

const rule = (more: Partial<d.Rule>): d.Rule => ({
  id: crypto.randomUUID(),
  triggerType: 'question',
  sourceQuestionId: null,
  sourceSectionId: null,
  operator: 'equals',
  comparisonValue: '',
  actionType: 'submit',
  targetSectionId: null,
  ...more,
});
const reopened = (draft: d.Draft) => {
  const read = d.fromKept(d.toKept(draft));
  if (!read.ok) throw new Error(read.why);
  return read.draft;
};

describe('what is kept', () => {
  test('every kind comes back exactly as it was', () => {
    expect(QUESTIONS).toHaveLength(15);
    const draft = full();
    expect(d.problemsOf(draft)).toEqual([]);
    expect(reopened(draft)).toEqual(draft);
  });
  test('an unfinished form is kept with its empty texts, spaces and half a rule', () => {
    const draft = full();
    const [first, second] = draft.sections as [d.Section, d.Section];
    const choice = first.questions.find(
      ({ type }) => type === 'single_choice'
    )!;
    const half: d.Draft = {
      ...draft,
      title: '  ',
      logicRules: [
        rule({ sourceQuestionId: choice.id, actionType: 'go_to_section' }),
      ],
      sections: [
        {
          ...first,
          title: ' a ',
          questions: first.questions.map((one) =>
            one === choice
              ? {
                  ...one,
                  title: '',
                  options: one.options.map((option) => ({
                    ...option,
                    label: '',
                  })),
                }
              : one
          ),
        },
        { ...second, questions: [] },
      ],
    };
    expect(reopened(half)).toEqual(half);
    const found = d.problemsOf(half);
    expect(found).toContainEqual({ at: 'form', why: 'title' });
    expect(found).toContainEqual({ at: choice.id, why: 'question' });
    expect(found).toContainEqual({ at: choice.id, why: 'option' });
    expect(found).toContainEqual({ at: second.id, why: 'empty' });
    expect(found).toContainEqual({ at: first.id, why: 'rule' });
  });
  test('it is always kept as a draft', () => {
    expect(
      JSON.parse(d.toKept({ ...full(), status: 'published' }).content).form
        .status
    ).toBe('draft');
  });
  test('what a newer app wrote, or what is no form, is not opened', () => {
    const kept = d.toKept(full());
    expect(
      d.fromKept({
        ...kept,
        content: kept.content.replace('"format":1', '"format":2'),
      })
    ).toEqual({ ok: false, why: 'newer' });
    for (const content of [
      '',
      'null',
      '[]',
      '{}',
      '{"format":1}',
      '{"format":1,"form":{}}',
      '{"format":"1","form":{}}',
    ])
      expect(d.fromKept({ title: '', content })).toEqual({
        ok: false,
        why: 'broken',
      });
  });
});

describe('building', () => {
  test('choices stay between kinds with choices, and rules on them too', () => {
    const draft = full();
    const single = draft.sections[0]!.questions.find(
      ({ type }) => type === 'single_choice'
    )!;
    const ruled = {
      ...draft,
      logicRules: [
        rule({
          sourceQuestionId: single.id,
          comparisonValue: single.options[0]!.value,
        }),
      ],
    };
    const dropdown = d.changeKind(ruled, single, 'dropdown', words);
    const now = dropdown.sections[0]!.questions.find(
      ({ id }) => id === single.id
    )!;
    expect(now.options).toEqual(single.options);
    expect(dropdown.logicRules).toHaveLength(1);
    const text = d.changeKind(dropdown, now, 'short_text', words);
    expect(
      text.sections[0]!.questions.find(({ id }) => id === single.id)!.options
    ).toEqual([]);
    expect(text.logicRules).toHaveLength(0);
  });
  test('a rule goes with its question, its choice or its section', () => {
    const draft = full();
    const [first, second] = draft.sections as [d.Section, d.Section];
    const single = first.questions.find(
      ({ type }) => type === 'single_choice'
    )!;
    const ruled = {
      ...draft,
      logicRules: [
        rule({
          sourceQuestionId: single.id,
          comparisonValue: single.options[1]!.value,
          actionType: 'go_to_section',
          targetSectionId: second.id,
        }),
      ],
    };
    expect(
      d.editQuestion(ruled, single.id, { options: [single.options[1]!] })
        .logicRules
    ).toHaveLength(1);
    expect(
      d.editQuestion(ruled, single.id, { options: [single.options[0]!] })
        .logicRules
    ).toHaveLength(0);
    expect(
      d.removeQuestion(ruled, first.id, single.id).logicRules
    ).toHaveLength(0);
    expect(d.removeSection(ruled, second.id).logicRules).toHaveLength(0);
  });
  test('a question moves on into the next section and back, and none is lost', () => {
    const draft = full();
    const [first, second] = draft.sections as [d.Section, d.Section];
    const last = first.questions.at(-1)!;
    const over = d.moveQuestion(draft, first.id, last.id, 1);
    expect(over.sections[1]!.questions.map(({ id }) => id)).toEqual([
      last.id,
      second.questions[0]!.id,
    ]);
    expect(d.moveQuestion(over, second.id, last.id, -1)).toEqual(draft);
    expect(d.moveQuestion(draft, first.id, first.questions[0]!.id, -1)).toBe(
      draft
    );
  });
  test('the last section stays', () => {
    const draft = d.newDraft(words);
    expect(d.removeSection(draft, draft.sections[0]!.id)).toBe(draft);
  });
});

describe('files of the web app', () => {
  test('a form goes out and comes in as a new one, with rules that still fit', () => {
    const draft = full();
    const [first, second] = draft.sections as [d.Section, d.Section];
    const single = first.questions.find(
      ({ type }) => type === 'single_choice'
    )!;
    const ruled = {
      ...draft,
      logicRules: [
        rule({
          sourceQuestionId: single.id,
          comparisonValue: single.options[0]!.value,
          actionType: 'go_to_section',
          targetSectionId: second.id,
        }),
      ],
    };
    const file = d.toFile(ruled);
    expect(formExportEnvelopeSchema.safeParse(JSON.parse(file)).success).toBe(
      true
    );
    const { draft: back, leftOut } = d.fromFile(file)!;
    expect(leftOut).toBe(false);
    expect(d.problemsOf(back)).toEqual([]);
    const now = back.sections[0]!.questions.find(
      ({ type }) => type === 'single_choice'
    )!;
    expect(now.id).not.toBe(single.id);
    expect(back.logicRules[0]).toMatchObject({
      sourceQuestionId: now.id,
      targetSectionId: back.sections[1]!.id,
      comparisonValue: now.options[0]!.value,
    });
  });
  test('a published form comes in as a draft, and double values of choices are parted', () => {
    const file = JSON.parse(d.toFile(full()));
    file.form.status = 'published';
    const choice = file.form.sections[0].questions.find(
      (one: d.Question) => one.type === 'dropdown'
    );
    choice.options[1].value = choice.options[0].value;
    const back = d.fromFile(JSON.stringify(file))!.draft;
    expect(back.status).toBe('draft');
    const { options } = back.sections[0]!.questions.find(
      ({ type }) => type === 'dropdown'
    )!;
    expect(new Set(options.map(({ value }) => value)).size).toBe(2);
  });
  test('what sends people or answers elsewhere does not come in, and that is said', () => {
    const plainFile = JSON.parse(d.toFile(full()));
    const task = {
      enabled: true,
      listId: crypto.randomUUID(),
      titlePrefix: 'New',
    };
    for (const [part, name, value] of [
      ['settings', 'redirectUrl', 'https://example.com/elsewhere'],
      ['settings', 'notificationEmails', ['someone@example.com']],
      ['settings', 'autoCreateTask', task],
      ['seo', 'canonicalUrl', 'https://example.com/other'],
    ] as const) {
      const file = structuredClone(plainFile);
      file.form[part][name] = value;
      const back = d.fromFile(JSON.stringify(file))!;
      expect(back.leftOut).toBe(true);
      const { content } = d.toKept(back.draft);
      expect(content).not.toContain('example.com');
      expect(back.draft.settings.autoCreateTask).toEqual({
        enabled: false,
        listId: null,
        titlePrefix: '',
      });
    }
  });
  test('a rule with a text that could not be opened again does not come in', () => {
    const draft = full();
    const question = draft.sections[0]!.questions[0]!;
    const fileWith = (length: number) => {
      const file = JSON.parse(d.toFile(draft));
      file.form.logicRules = [
        rule({
          sourceQuestionId: question.id,
          comparisonValue: 'a'.repeat(length),
        }),
      ];
      return JSON.stringify(file);
    };
    expect(d.fromFile(fileWith(2_000))?.draft.logicRules).toHaveLength(1);
    expect(d.fromFile(fileWith(2_001))).toBeNull();
  });
  test('anything else is refused', () => {
    for (const text of [
      '',
      '{',
      'null',
      '{}',
      d.toKept(full()).content,
      ' '.repeat(d.LONGEST + 1),
    ])
      expect(d.fromFile(text)).toBeNull();
  });
});

test('a formatted text becomes lines and never a tag', () => {
  expect(
    linesOf(
      '<h2>Hi</h2><p>One<br>two &amp; three</p><ul><li><strong>four</strong></li></ul><img src=x onerror=alert(1)>'
    )
  ).toEqual([
    { kind: 'heading', text: 'Hi' },
    { kind: 'text', text: 'One' },
    { kind: 'text', text: 'two & three' },
    { kind: 'item', text: 'four' },
  ]);
  expect(isFormatted('a < b and x <y> z')).toBe(false);
});
test('what somebody typed keeps its signs, and only formatting goes', () => {
  for (const typed of [
    'A short_text',
    'first_last_name',
    '1. Your name',
    '2 * 3 * 4',
    '5* hotel',
    '~10 people',
    'a < b',
    'Q&amp;A',
  ])
    expect(plain(typed)).toBe(typed);
  expect(plain('# **Your** _name_')).toBe('Your name');
  expect(plain('<p>Q&amp;A for <strong>file_name</strong></p>')).toBe(
    'Q&A for file_name'
  );
  expect(linesOf('- one_two\n1. three\n# four')).toEqual([
    { kind: 'item', text: 'one_two' },
    { kind: 'text', text: '1. three' },
    { kind: 'heading', text: 'four' },
  ]);
});
test('both languages have every text, with the same places', () => {
  const places = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  expect(Object.keys(vi)).toEqual(Object.keys(en));
  for (const [key, text] of Object.entries(en)) {
    expect(key.startsWith('forms.')).toBe(true);
    expect(places(vi[key as keyof typeof en])).toEqual(places(text));
    expect(vi[key as keyof typeof en]).not.toBe('');
  }
});
