import type { DataSet } from './generate';
import type { Question } from './questions';
import type { Lang } from './sets';

const VI = /(?<![\p{L}])(?:là|và|của|các|những|không|có|được|này|cho|theo|trong|người|bản ghi|với|ngày|dự án|phụ trách)(?![\p{L}])/giu;
const EN = /(?<![\p{L}])(?:the|is|are|was|of|and|to|in|on|for|that|this|with|records?|by|as|does|do|not)(?![\p{L}])/giu;

/** The language most of an answer is in. Names and quotes from records in the other language do not decide it. */
export function languageOf(answer: string): Lang | null {
  const text = answer.normalize('NFC').replace(/[*_`]|"[^"\n]*"|“[^”\n]*”/g, '');
  const vi = text.match(VI)?.length ?? 0;
  const en = text.match(EN)?.length ?? 0;
  return vi === en ? null : vi > en ? 'vi' : 'en';
}

/** Questions in one language while Lumen's interface is in the other, in both at once, and without any language. */
export function languageSet(data: DataSet): DataSet {
  const find = (kind: Question['kind'], lang: Lang, at = 0) => data.questions.filter((item) => item.kind === kind && item.lang === lang)[at]!;
  const other = (question: Question): Question => ({ ...question, interface: question.lang === 'vi' ? 'en' : 'vi' });
  const crossed = (['en', 'vi'] as const).flatMap((lang) => [find('lookup', lang), find('moved', lang), find('why', lang), find('person', lang), find('unanswerable', lang)].map(other));
  const [who, whoVi, when] = [find('lookup', 'en', 1), find('lookup', 'vi', 1), find('moved', 'en', 1)];
  const ask = (question: Question, text: string, lang: Lang, ui: Lang, answerIn?: Lang | null): Question => ({ ...question, ask: text, lang, interface: ui, ...(answerIn === undefined ? {} : { answerIn }) });
  const name = who.ask.replace(/^.* for (.*)\?$/, '$1');
  const nameVi = whoVi.ask.replace(/^.* cho (.*)\?$/, '$1');
  const place = when.ask.replace(/^When does (.*) open now\?$/, '$1');
  const mixed = [
    ask(who, `Ai là project lead của dự án ${name}?`, 'vi', 'en'),
    ask(whoVi, `Who is người phụ trách for ${nameVi}?`, 'en', 'vi', null),
    // Asking for a language wins over the language of the question.
    ask(whoVi, `Please answer in English: ${whoVi.ask}`, 'vi', 'vi', 'en'),
    ask(when, `Trả lời bằng tiếng Việt: ${when.ask}`, 'en', 'en', 'vi'),
    // Only a name: the interface decides. Any true answer will do.
    ask({ ...who, accept: [] }, place, 'en', 'en'),
    ask({ ...who, accept: [] }, place, 'vi', 'vi'),
  ];
  return { ...data, questions: [...crossed, ...mixed].map((question, index) => ({ ...question, id: `lang-${data.set}-${String(index + 1).padStart(2, '0')}` })) };
}
