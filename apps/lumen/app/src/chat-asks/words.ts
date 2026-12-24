import type { ChatTurn } from '../chat/types';
import type { Locale } from '../generate/types';
import { ASK_LIMITS, type AskCard, type AskOption, type AskPick, type AskQuestion } from './types';
import { limitsText, valueText } from './values';

export const ASK_WORDS = {
  en: { yes: 'Yes', no: 'No', decide: 'You decide', other: 'Something else', recommended: 'recommended', several: 'You can choose several.' },
  vi: { yes: 'Có', no: 'Không', decide: 'Lumen quyết định giúp', other: 'Ý khác', recommended: 'nên chọn', several: 'Bạn có thể chọn nhiều mục.' },
} as const satisfies Record<Locale, object>;

/** Words of a model inside Markdown: they are read as they are and never become a link, a picture or a heading. An amount such as -1.5 is none of these. */
const escaped = (text: string) => text.replace(/[\\`*_{}[\]()#+!|~<>]/g, '\\$&').replace(/^(\s*)([-=])(?!\d)/, '$1\\$2').replace(/^(\s*\d+)([.)])(?!\d)/, '$1\\$2');

/** What can be chosen, in the order of the places in `picked`. */
export const optionsOf = ({ kind, options }: AskQuestion, locale: Locale): AskOption[] => kind === 'yes_no'
  ? (['yes', 'no'] as const).map((key) => ({ label: ASK_WORDS[locale][key] })) : options ?? [];

/** The questions as plain text, for an older Lumen, a copy, a search and the model of the next message. */
export function askText(questions: readonly AskQuestion[], locale: Locale) {
  const words = ASK_WORDS[locale];
  return questions.map((item) => [
    `**${escaped(item.question)}**${item.kind === 'multiple' ? ` ${words.several}` : ''}`,
    ...[limitsText(item, locale)].filter(Boolean).map(escaped),
    ...(item.suggested ? [`- ${escaped(valueText(item, item.suggested, locale))} (${words.recommended})`] : []),
    ...optionsOf(item, locale).map((option) => `- ${escaped(option.label)}${option.note ? `: ${escaped(option.note)}` : ''}${option.recommended ? ` (${words.recommended})` : ''}`),
  ].join('\n')).join('\n\n');
}

/** The end of a long question, as that is where it asks. Whole words, and never half a character. */
function asked(question: string, most: number) {
  const signs = [...question];
  if (signs.length <= most) return question;
  const end = signs.slice(1 - most).join('');
  const word = end.indexOf(' ');
  return `…${word >= 0 && word < end.length / 2 ? end.slice(word + 1) : end}`;
}

/**
 * The person's message for a card. Questions and options are the model's words, so they stand in quoted lines: nothing is
 * learned from those, and they choose no step of a plan. Only what the person wrote stands outside.
 */
export function answerText({ questions }: Pick<AskCard, 'questions'>, picks: readonly AskPick[], locale: Locale) {
  return questions.map((item, at) => {
    const { picked = [], text, ...value } = picks[at] ?? {};
    const options = optionsOf(item, locale);
    const own = text?.trim();
    const chosen = value.value === undefined ? picked.map((place) => options[place]!.label) : [valueText(item, value, locale)];
    const quoted = [escaped(asked(item.question, Math.floor(ASK_LIMITS.quoted / questions.length))), ...(chosen.length ? chosen : own ? [] : [ASK_WORDS[locale].decide]).map((label) => `- ${escaped(label)}`)];
    return `${quoted.map((line) => `> ${line}`).join('\n')}${own ? `\n\n${own}` : ''}`;
  }).join('\n\n');
}

/**
 * What of a message the person wrote. An answer to a card repeats the model's words, also in what was chosen, so the title of
 * a record on a card is not one that the person said.
 */
export const writtenIn = ({ question, activity }: Pick<ChatTurn, 'question'> & { activity?: Pick<NonNullable<ChatTurn['activity']>, 'answers'> }) =>
  activity?.answers ? activity.answers.flatMap(({ text }) => text ?? []).join('\n') : question;
/** The same for a message that is not stored. */
export const asSent = ({ question, answers }: { question: string; answers?: AskPick[] }) => ({ question, activity: { answers } });

/** Only what the person chose or wrote. A question can name what they do not want, so its words are not theirs. */
export const answeredText = ({ questions }: Pick<AskCard, 'questions'>, picks: readonly AskPick[], locale: Locale) => questions.flatMap((item, at) => {
  const { picked = [], text } = picks[at] ?? {};
  const options = optionsOf(item, locale);
  return [...picked.flatMap((place) => options[place]?.label ?? []), ...(text ? [text] : [])];
}).join('\n');
