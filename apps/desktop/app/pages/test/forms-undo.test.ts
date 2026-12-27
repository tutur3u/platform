import { expect, test } from 'bun:test';
import * as d from '../src/ui/routes/forms/draft';
import { losesMore, Steps, undo } from '../src/ui/routes/forms/undo';
import { full, words } from './forms-help';

/** A form with a rule from a choice in the first section to the second. */
function ruled() {
  const draft = full();
  const [first, second] = draft.sections as [d.Section, d.Section];
  const choice = first.questions.find(({ type }) => type === 'single_choice')!;
  const rule: d.Rule = {
    id: 'rule',
    triggerType: 'question',
    sourceQuestionId: choice.id,
    sourceSectionId: null,
    operator: 'equals',
    comparisonValue: choice.options[0]!.value,
    actionType: 'go_to_section',
    targetSectionId: second.id,
  };
  const was: d.Draft = { ...draft, logicRules: [rule] };
  return { was, first, second, choice };
}

test('whatever one press takes away comes back where it was, with its rules', () => {
  const { was, first, second, choice } = ruled();
  const steps = {
    section: d.removeSection(was, first.id),
    target: d.removeSection(was, second.id),
    question: d.removeQuestion(was, first.id, choice.id),
    option: d.editQuestion(was, choice.id, {
      options: choice.options.slice(1),
    }),
    kind: d.changeKind(was, choice, 'short_text', words),
    rule: d.removeRule(was, 'rule'),
  };
  for (const [name, left] of Object.entries(steps)) {
    expect(left.logicRules, name).toHaveLength(0);
    expect(undo(was, left, left), name).toEqual(was);
  }
});
test('what was written since stays', () => {
  const { was, first, second, choice } = ruled();
  const left = d.removeQuestion(was, first.id, choice.id);
  const other = left.sections[0]!.questions[0]!;
  const added = d.newQuestion('date', words);
  const since = d.addQuestion(
    d.editQuestion({ ...left, title: 'New title' }, other.id, {
      title: 'Changed since',
    }),
    second.id,
    added
  );
  const back = undo(was, left, since);
  expect(back.title).toBe('New title');
  expect(back.sections[0]!.questions.map(({ id }) => id)).toEqual(
    first.questions.map(({ id }) => id)
  );
  expect(back.sections[0]!.questions[0]!.title).toBe('Changed since');
  expect(back.sections[1]!.questions.at(-1)).toEqual(added);
  expect(back.logicRules).toEqual(was.logicRules);
  // Twice does nothing more.
  expect(undo(was, left, back)).toEqual(back);
});
test('two steps can be undone in either order', () => {
  const { was, first, second, choice } = ruled();
  const one = d.removeQuestion(was, first.id, choice.id);
  const two = d.removeSection(one, second.id);
  expect(undo(was, one, undo(one, two, two)).sections).toEqual(was.sections);
  expect(undo(one, two, undo(was, one, two)).sections).toEqual(was.sections);
});
test('another kind keeps what was written into the question since', () => {
  const { was, choice } = ruled();
  const left = d.changeKind(was, choice, 'long_text', words);
  const since = d.editQuestion(left, choice.id, { title: 'Why?' });
  const now = undo(was, left, since).sections[0]!.questions.find(
    ({ id }) => id === choice.id
  )!;
  expect(now).toEqual({ ...choice, title: 'Why?' });
});
test('steps that need each other come back whole, the newest first', () => {
  const { was, first, choice } = ruled();
  const inside = (draft: d.Draft) =>
    draft.sections[0]!.questions.find(({ id }) => id === choice.id)!;
  const kind = (draft: d.Draft, type: d.Kind) =>
    d.changeKind(draft, inside(draft), type, words);
  const pairs: [(draft: d.Draft) => d.Draft, (draft: d.Draft) => d.Draft][] = [
    // A question, and then its section.
    [
      (draft) => d.removeQuestion(draft, first.id, choice.id),
      (draft) => d.removeSection(draft, first.id),
    ],
    // A choice, and then the kind.
    [
      (draft) =>
        d.editQuestion(draft, choice.id, { options: choice.options.slice(1) }),
      (draft) => kind(draft, 'long_text'),
    ],
    // One kind, and then another.
    [(draft) => kind(draft, 'rating'), (draft) => kind(draft, 'email')],
  ];
  for (const [one, two] of pairs) {
    const steps = new Steps();
    const middle = one(was);
    steps.add(was, middle, 'question');
    const end = two(middle);
    steps.add(middle, end, 'section');
    expect(steps.newest).toBe('section');
    const back = steps.undoNewest(end);
    expect(back).toEqual(middle);
    expect(steps.newest).toBe('question');
    expect(steps.undoNewest(back)).toEqual(was);
    expect(steps.newest).toBeUndefined();
    expect(steps.undoNewest(was)).toBe(was);
  }
});
test('undo is offered for a kind only when something goes with it', () => {
  const { was, second, choice } = ruled();
  const offers = (draft: d.Draft, question: d.Question, kind: d.Kind) =>
    losesMore(question, draft, d.changeKind(draft, question, kind, words));
  expect(offers(was, choice, 'short_text')).toBe(true);
  expect(offers(was, choice, 'dropdown')).toBe(false);
  const text = second.questions[0]!;
  expect(offers(was, text, 'email')).toBe(false);
  const settings = { placeholder: 'Your name' };
  const filled = d.editQuestion(was, text.id, { settings });
  expect(offers(filled, { ...text, settings }, 'email')).toBe(true);
  // Only a rule goes with it.
  const [rule] = was.logicRules as [d.Rule];
  const onText = { ...rule, sourceQuestionId: text.id, comparisonValue: 'a' };
  expect(offers({ ...was, logicRules: [onText] }, text, 'email')).toBe(true);
});
