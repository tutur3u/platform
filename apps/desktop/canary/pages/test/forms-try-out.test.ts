import { expect, test } from 'bun:test';
import * as d from '../src/ui/routes/forms/draft';
import { keeper } from '../src/ui/routes/forms/keeper';
import { NotDone } from '../src/ui/routes/forms/not-done';
import { Saver } from '../src/ui/routes/forms/saver';
import {
  type Answers,
  answer,
  back,
  begin,
  canGoBack,
  endsHere,
  next,
  screenOf,
  type TryOut,
  wrongWith,
} from '../src/ui/routes/forms/tryout';
import { full, words } from './forms-help';

const RIGHT: Record<string, string | string[]> = {
  short_text: 'a',
  long_text: 'b',
  email: 'an@example.com',
  phone: '+84 900 000 000',
  number: '2.5',
  url: 'https://example.com',
  linear_scale: '3',
  rating: '4',
  nps: '0',
  date: '2026-12-24',
  time: '18:30',
};
const rightFor = (question: d.Question) =>
  RIGHT[question.type] ??
  (question.type === 'multiple_choice' || question.type === 'ranking'
    ? question.options.map(({ value }) => value)
    : question.options[0]!.value);

test('every kind can be answered to the end, one at a time and by section', () => {
  for (const displayMode of ['one_question', 'sections'] as const) {
    const draft = full();
    const required = {
      ...draft,
      settings: { ...draft.settings, displayMode },
      sections: draft.sections.map((section) => ({
        ...section,
        questions: section.questions.map((one) => ({ ...one, required: true })),
      })),
    };
    const form = d.toDefinition(required);
    let state = next(form, begin(form));
    let screens = 0;
    while (state.stage === 'questions' && screens < 50) {
      screens++;
      const { step } = screenOf(form, state)!;
      const refused = next(form, state);
      expect(refused.places).toEqual(state.places);
      expect(Object.keys(refused.wrong)).toEqual(step.answerableQuestionIds);
      state = refused;
      for (const id of step.answerableQuestionIds)
        state = answer(
          state,
          id,
          rightFor(step.questions.find((one) => one.id === id)! as d.Question)
        );
      state = next(form, state);
    }
    expect(state.stage).toBe('done');
    expect(screens).toBe(displayMode === 'sections' ? 2 : 16);
  }
});

test('an answer that does not fit is held back', () => {
  const form = d.toDefinition(full());
  for (const [type, value] of [
    ['email', 'nobody'],
    ['url', 'javascript:alert(1)'],
    ['number', 'x'],
    ['phone', '12'],
  ]) {
    const question = form.sections[0]!.questions.find(
      (one) => one.type === type
    )!;
    expect(wrongWith(question, { [question.id]: value! })).toBe('value');
    expect(wrongWith(question, {})).toBeNull();
  }
});

function branched() {
  const draft = d.newDraft(words);
  const choice = { ...d.newQuestion('single_choice', words), title: 'Which?' };
  const [a, b, c] = ['A', 'B', 'C'].map((title) =>
    d.newSection(title, words)
  ) as [d.Section, d.Section, d.Section];
  const must = { ...b.questions[0]!, required: true };
  const rule: d.Rule = {
    id: 'r',
    triggerType: 'question',
    sourceQuestionId: choice.id,
    sourceSectionId: null,
    operator: 'equals',
    comparisonValue: choice.options[1]!.value,
    actionType: 'go_to_section',
    targetSectionId: c.id,
  };
  const form = d.toDefinition({
    ...draft,
    settings: { ...draft.settings, welcomeEnabled: false },
    sections: [{ ...a, questions: [choice] }, { ...b, questions: [must] }, c],
    logicRules: [rule],
  });
  return { form, choice, b, c, must };
}
test('a rule skips a section, and its required question with it', () => {
  const { form, choice, c } = branched();
  const start = answer(begin(form), choice.id, choice.options[1]!.value);
  const third = next(form, start);
  expect(third.places.at(-1)!.section).toBe(c.id);
  expect(endsHere(form, third)).toBe(true);
  expect(next(form, third).stage).toBe('done');
});
test('going back and choosing otherwise takes the other way', () => {
  const { form, choice, b, must } = branched();
  const third = next(
    form,
    answer(begin(form), choice.id, choice.options[1]!.value)
  );
  const first = back(third);
  expect(canGoBack(first)).toBe(false);
  const second = next(form, answer(first, choice.id, choice.options[0]!.value));
  expect(second.places.at(-1)!.section).toBe(b.id);
  expect(next(form, second).wrong).toEqual({ [must.id]: 'required' });
});
test('starting over forgets every answer', () => {
  const { form, choice } = branched();
  const state: TryOut = answer(begin(form), choice.id, 'x');
  expect(state.answers).toEqual({ [choice.id]: 'x' } as Answers);
  expect(begin(form).answers).toEqual({});
});

test('no answer has a way out of the page', async () => {
  const at = (name: string) =>
    Bun.file(new URL(`../src/ui/routes/forms/${name}`, import.meta.url)).text();
  // These two hold answers. They may not know the calls, the browser's stores or the network.
  for (const name of ['tryout.ts', 'try-out.tsx', 'answer-field.tsx'])
    expect(await at(name)).not.toMatch(
      /calls'|this-mac|localStorage|sessionStorage|indexedDB|fetch\(|writePreference|clipboard/
    );
  expect(await at('calls.ts')).not.toMatch(/answers:/);
});

test('a save whose answer was lost to the lock is not taken for somebody else’s', async () => {
  const kept = { id: 'a', title: 'Old', content: '{}', changed_at: 1 };
  let loses = false;
  let arrives = true;
  const save = keeper('a', 1, {
    read: async () => ({ ...kept }),
    change: async (_id, seen, fields) => {
      if (loses && !arrives) throw new NotDone('unknown');
      if (seen !== kept.changed_at) throw new NotDone('changed');
      Object.assign(kept, fields, { changed_at: kept.changed_at + 1 });
      if (loses) throw new NotDone('unknown');
      return kept;
    },
  });
  const typed = (title: string) => ({ title, content: '{}' });
  for (arrives of [true, false]) {
    loses = true;
    await expect(save(typed('One'))).rejects.toThrow('unknown');
    loses = false;
    await save(typed('Two'));
    expect(kept.title).toBe('Two');
  }
  // Somebody else wrote in between: that stays.
  loses = true;
  await expect(save(typed('Three'))).rejects.toThrow('unknown');
  loses = false;
  Object.assign(kept, { title: 'Theirs', changed_at: 99 });
  await expect(save(typed('Four'))).rejects.toThrow('changed');
  expect(kept.title).toBe('Theirs');
});
test('a save with signs that the store cleans is still known as one’s own', async () => {
  const kept = { id: 'a', title: 'Old', content: '{}', changed_at: 1 };
  let loses = true;
  const save = keeper('a', 1, {
    read: async () => ({ ...kept }),
    change: async (_id, seen) => {
      if (seen !== kept.changed_at) throw new NotDone('changed');
      kept.changed_at++;
      if (!loses) return kept;
      // As the store writes the text below.
      kept.title = 'Pasted\nhere';
      kept.content = JSON.stringify({ a: 'one\ntwo' });
      throw new NotDone('unknown');
    },
  });
  const pasted = {
    title: 'Pasted\r\nhere\u0007',
    content: JSON.stringify({ a: 'one\rtwo\u007f\u0000' }),
  };
  await expect(save(pasted)).rejects.toThrow('unknown');
  loses = false;
  await save({ title: 'Next', content: '{}' });
  expect(kept.changed_at).toBe(3);
});
test('after two lost answers, what is on the screen is what is kept', async () => {
  const kept = { id: 'a', title: 'First', content: '{}', changed_at: 1 };
  // The first is lost with its save, the second is saved and only its answer is lost.
  const turns = ['lost', 'saved', 'good'];
  const save = keeper('a', 1, {
    read: async () => ({ ...kept }),
    change: async (_id, seen, fields) => {
      const turn = turns.shift();
      if (turn === 'lost') throw new NotDone('failed');
      if (seen !== kept.changed_at) throw new NotDone('changed');
      Object.assign(kept, fields, { changed_at: kept.changed_at + 1 });
      if (turn === 'saved') throw new NotDone('unknown');
      return kept;
    },
  });
  const draft = (title: string) => ({ title, content: '{}' });
  const saver = new Saver(draft('First'), save, () => {});
  for (const title of ['Second', 'Third']) {
    saver.edit(draft(title));
    expect(await saver.flush()).toBe(false);
    expect(saver.isDirty).toBe(true);
  }
  expect(kept.title).toBe('Third');
  saver.edit(draft('First'));
  expect(saver.isDirty).toBe(true);
  expect(await saver.flush()).toBe(true);
  expect(kept.title).toBe('First');
});
test('typing during a save gets a save of its own, one after the other', async () => {
  const written: string[] = [];
  let running = 0;
  const saver = new Saver(
    '',
    async (value) => {
      expect(++running).toBe(1);
      await Bun.sleep(2);
      written.push(value);
      running--;
    },
    () => {}
  );
  saver.edit('a');
  const first = saver.flush();
  saver.edit('ab');
  expect(await Promise.all([first, saver.flush()])).toEqual([true, true]);
  expect(written).toEqual(['a', 'ab']);
  expect(saver.isDirty).toBe(false);
});
test('a failed save is told, not repeated, and tried again when asked', async () => {
  let works = false;
  let tries = 0;
  const saver = new Saver(
    '',
    async () => {
      tries++;
      if (!works) throw new Error('no');
    },
    () => {}
  );
  saver.edit('a');
  expect(await saver.flush()).toBe(false);
  expect(await saver.flush()).toBe(false);
  expect([tries, saver.isDirty]).toEqual([1, true]);
  works = true;
  expect(await saver.flush(true)).toBe(true);
  expect(saver.isDirty).toBe(false);
});
test('whoever waits for a running save sees how it ended', async () => {
  const saver = new Saver(
    '',
    async () => {
      await Bun.sleep(2);
      throw new NotDone('failed');
    },
    () => {}
  );
  await saver.settled();
  saver.edit('a');
  void saver.flush();
  expect([saver.isBusy, saver.failure]).toEqual([true, undefined]);
  await saver.settled();
  expect(saver.isBusy).toBe(false);
  expect(saver.failure).toBeInstanceOf(NotDone);
});

test('a long answer stays whole until it fits, even when optional', () => {
  const question = d
    .toDefinition(full())
    .sections[0]!.questions.find((one) => one.type === 'long_text')!;
  const text = 'a'.repeat(16_000);
  expect(wrongWith(question, { [question.id]: text })).toBeNull();
  expect(wrongWith(question, { [question.id]: text + 'b' })).toBe('long');
  expect(wrongWith(question, { [question.id]: ' '.repeat(16_001) })).toBe(
    'long'
  );
});
