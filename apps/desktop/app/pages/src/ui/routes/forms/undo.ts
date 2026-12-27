import { type Draft, type Question, withoutLostRules } from './draft';
import { isOptionListQuestionType } from './web/block-utils';

/** What can be lost by one press. */
export type Gone = 'section' | 'question' | 'choice' | 'kind' | 'rule';

/** Whether another kind took along choices, settings or rules, and not only the name of the kind. */
export const losesMore = (question: Question, was: Draft, left: Draft) =>
  left.logicRules.length < was.logicRules.length ||
  Object.values(question.settings).some((value) => value != null) ||
  (question.options.length > 0 &&
    left.sections.some(({ questions }) =>
      questions.some(
        ({ id, type }) => id === question.id && !isOptionListQuestionType(type)
      )
    ));

/** Those of `was` that this one step took away, each behind the one it stood behind. */
function putBack<Item extends { id: string }>(
  was: Item[],
  left: Item[],
  now: Item[]
): Item[] {
  const has = (items: Item[], { id }: Item) =>
    items.some((item) => item.id === id);
  let next = now;
  was.forEach((one, index) => {
    if (has(left, one) || has(next, one)) return;
    const before = was.slice(0, index).findLast((item) => has(next, item));
    const at = next.findIndex((item) => item.id === before?.id) + 1;
    next = next.toSpliced(at, 0, one);
  });
  return next;
}

/** Undoes the step from `was` to `left`, and keeps everything written since. */
export function undo(was: Draft, left: Draft, now: Draft): Draft {
  const questionsLeft = new Map(
    left.sections.flatMap(({ questions }) =>
      questions.map((question) => [question.id, question])
    )
  );
  const questionBack = (old: Question, question: Question): Question => {
    const after = questionsLeft.get(old.id);
    if (!after) return question;
    if (old.type === after.type)
      return {
        ...question,
        options: putBack(old.options, after.options, question.options),
      };
    const { type, settings, options } = old;
    return {
      ...question,
      type,
      settings,
      options,
      title: question.title === after.title ? old.title : question.title,
    };
  };
  const old = new Map(
    was.sections.flatMap(({ questions }) =>
      questions.map((question) => [question.id, question])
    )
  );
  const sections = putBack(was.sections, left.sections, now.sections).map(
    (section) => {
      const before = was.sections.find(({ id }) => id === section.id);
      const after = left.sections.find(({ id }) => id === section.id);
      const questions =
        before && after
          ? putBack(before.questions, after.questions, section.questions)
          : section.questions;
      return {
        ...section,
        questions: questions.map((question) => {
          const one = old.get(question.id);
          return one ? questionBack(one, question) : question;
        }),
      };
    }
  );
  return withoutLostRules({
    ...now,
    sections,
    logicRules: putBack(was.logicRules, left.logicRules, now.logicRules),
  });
}

/** What can be undone. Always the newest step first, because an older one may need what a newer one took. */
export class Steps {
  #all: { was: Draft; left: Draft; gone: Gone }[] = [];
  /** What the newest step took away, if there is one. */
  get newest(): Gone | undefined {
    return this.#all.at(-1)?.gone;
  }
  add(was: Draft, left: Draft, gone: Gone) {
    this.#all.push({ was, left, gone });
  }
  undoNewest(now: Draft): Draft {
    const step = this.#all.pop();
    return step ? undo(step.was, step.left, now) : now;
  }
  clear() {
    this.#all = [];
  }
}
