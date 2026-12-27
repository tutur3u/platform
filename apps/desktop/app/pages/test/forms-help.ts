import * as d from '../src/ui/routes/forms/draft';
import { BLOCKS, QUESTIONS } from '../src/ui/routes/forms/kinds';

export const words: d.Words = {
  section: 'Section 1',
  option: 'Choice',
  done: 'Done',
  thanks: 'Thanks',
  textBlock: 'Text',
  divider: 'Divider',
  pageBreak: 'Break',
  npsLow: 'No',
  npsHigh: 'Yes',
};
/** A finished form with every kind that can be added. */
export function full(): d.Draft {
  const draft = d.newDraft(words);
  const questions = [...QUESTIONS, ...BLOCKS].map((kind) => ({
    ...d.newQuestion(kind, words),
    title: `A ${kind}`,
  }));
  return {
    ...draft,
    title: 'All of them',
    sections: [
      { ...draft.sections[0]!, questions },
      d.newSection('Second', words),
    ].map((section) => ({
      ...section,
      questions: section.questions.map((one) => ({
        ...one,
        title: one.title || 'Q',
      })),
    })),
  };
}
