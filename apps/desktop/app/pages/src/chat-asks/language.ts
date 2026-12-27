import { questionLanguage } from '../generate/ask-totals';
import { type Locale, LOCALES } from '../generate/types';
import type { AskQuestion } from './types';
import { writtenIn } from './words';

/** The language of a text when that does not depend on the page. It only tells Vietnamese from others. */
function clearly(text: string): Locale | undefined {
  const [first, ...rest] = LOCALES.map((locale) => questionLanguage(text, locale));
  return rest.every((language) => language === first) ? first : undefined;
}
const marked = (text: string) => text.normalize('NFC').match(/\p{L}+/gu)?.filter((word) => /[^\p{ASCII}]/u.test(word)) ?? [];
/** The first word of a sentence has a capital anyway. */
const sentence = (text: string) => text.replace(/(^|[.!?…:]\P{L}*\s\P{L}*)(\p{Lu})/gu, (_, before: string, first: string) => before + first.toLowerCase());
/** Without what has a capital inside a sentence: "Đà Nẵng" makes no Vietnamese question. */
const nameless = (text: string) => sentence(text.normalize('NFC')).replace(/(?<!\p{L})\p{Lu}\p{L}*/gu, ' ');

/**
 * Whether a card is in another language than the person's message. No list of words: a message that is clearly not Vietnamese
 * and has no letter with a mark is no French, Spanish or Portuguese one of any length, and a card for it has such letters only
 * in names, which begin with a capital inside a sentence or at the start of an option. A card that is wrongly held for foreign,
 * such as one with a "café", costs little, as its question then comes in words.
 */
export function foreign(message: string, questions: readonly AskQuestion[]) {
  const theirs = clearly(message);
  if (!theirs) return false;
  const asks = clearly(questions.map(({ question }) => theirs === 'vi' ? question : nameless(question)).join('\n'));
  if (asks && asks !== theirs) return true;
  if (theirs === 'vi' || marked(message).length) return false;
  const written = questions.flatMap(({ question, options = [], unit = '' }) => [sentence(question), unit, ...options.flatMap(({ label, note = '' }) => [label, note])]);
  return written.some((text) => /[¿¡]/.test(text) || marked(text).some((word) => word === word.toLowerCase()));
}

/** So many words besides names say in which language somebody writes. A few can be a title or an address. */
const TELLING = 6;
const telling = (text: string) => {
  const words = nameless(text);
  return (words.match(/\p{L}+/gu)?.length ?? 0) >= TELLING && clearly(words) !== undefined;
};
type Said = Parameters<typeof writtenIn>[0];
/**
 * The message whose language counts for an answer to a card: this one when the person wrote a whole sentence on the card, as
 * they may ask for another language there. Otherwise the last one before it that is more than such an answer.
 */
export const beganWith = (turns: readonly Said[], answer: string): { text: string; turn?: Said } => {
  if (telling(answer)) return { text: answer };
  const turn = turns.findLast((each) => !each.activity?.answers || telling(writtenIn(each)));
  return { text: turn ? writtenIn(turn) : '', turn };
};
