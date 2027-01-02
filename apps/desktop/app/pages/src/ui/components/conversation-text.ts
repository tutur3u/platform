import { plainText as withoutSigns, shorten } from '../../domain/plain-text';

/** The longest question the chat route accepts, quote included. */
export const QUESTION_LIMIT = 2_000;
/** The most messages one chat holds, as in the chat store. */
export const TURN_LIMIT = 300;
const QUOTE_LIMIT = 280;
const HOUR = 3_600_000;

/** An answer as one line of words, without its source numbers. */
export const plainText = (markdown: string) => withoutSigns(markdown.replace(/ ?\[\d{1,3}\](?![([:])/g, ''));

/** The start of a message, cut between words. */
export function excerpt(markdown: string, limit = QUOTE_LIMIT) {
  return shorten(plainText(markdown), limit);
}

/** Selected words are not Markdown any more, so only their gaps and their length change. */
export const quoteOf = (words: string) => shorten(words.replace(/\s+/g, ' ').trim(), QUOTE_LIMIT);

/** Letters left for the question after the quote it replies to. */
export const questionRoom = (quote?: string) => QUESTION_LIMIT - (quote ? quote.length + 4 : 0);

/** Letters above what fits. Spaces around a message are not sent, so they do not count. */
export const tooMany = (text: string, room: number) => Math.max(0, text.trim().length - room);

/**
 * A reply is stored as a Markdown quote above the question, so the model reads what it refers to
 * and the thread keeps it after a reload or an export.
 */
export const composeQuestion = (question: string, quote?: string) => {
  const text = question.trim();
  return quote && text ? `> ${quote}\n\n${text}` : text;
};

export function splitQuestion(question: string): { quote?: string; text: string } {
  const match = /^> ([^\n]+)\n\n([\s\S]+)$/.exec(question);
  return match ? { quote: match[1], text: match[2]! } : { text: question };
}

/** Selected words have gaps and lines where the stored text has a source number or a list, so only the letters count. */
const letters = (text: string) => text.replace(/\s+/g, '');

/**
 * Which of these bubbles the quote was taken from: the one that holds most of its sentences, counted from the first.
 * One alone can be as short as "Yes." The number of a source can stand between two of them on the page, so each is looked for by itself.
 */
export function quotedPart(shown: readonly string[], quote: string) {
  const sentences = quote.replace(/…$/, '').split(/[.!?](?=\s|$)/).map((sentence) => letters(sentence).slice(0, 60)).filter(Boolean);
  const held = shown.map((text) => { const missing = sentences.findIndex((sentence) => !letters(text).includes(sentence)); return missing < 0 ? sentences.length : missing; });
  return Math.max(0, held.indexOf(Math.max(...held)));
}

/** The latest earlier message that holds the quoted words, an answer or a question of one's own, so the quote can lead back to it. */
export function quotedTurn(turns: readonly { id: string; question: string; answer: string }[], before: number, quote: string): { id: string; mine: boolean } | undefined {
  const words = letters(quote.replace(/…$/, ''));
  if (!words) return undefined;
  for (let index = before - 1; index >= 0; index--) {
    const turn = turns[index];
    if (!turn) continue;
    const asked = splitQuestion(turn.question).text;
    // An answer often repeats its question. All of the question was quoted from the question.
    const whole = excerpt(asked) === quote && excerpt(turn.answer) !== quote;
    if (!whole && letters(plainText(turn.answer)).includes(words)) return { id: turn.id, mine: false };
    if (whole || letters(plainText(asked)).includes(words)) return { id: turn.id, mine: true };
  }
  return undefined;
}

/** The way from a question that has no answer yet back to what it quotes, when that is among the messages shown. */
export function wayBack(turns: readonly { id: string; question: string; answer: string }[], question: string, jump: (turnId: string, mine?: boolean, quote?: string) => void) {
  const { quote } = splitQuestion(question);
  const found = quote && quotedTurn(turns, turns.length, quote);
  return found ? () => jump(found.id, found.mine, quote) : undefined;
}

/** Leave room for the reply quote and the space between the draft and transcript. */
export function remainingForTranscript(draft: string, quote?: string) {
  const used = draft.trimEnd().length;
  return Math.max(0, questionRoom(quote) - used - (used ? 1 : 0));
}

/** Never shortens anything: the box says when it holds too much. */
export function appendText(draft: string, addition: string) {
  const added = addition.trim();
  if (!added) return draft;
  const before = draft.trimEnd();
  return before ? `${before} ${added}` : added;
}

/** A time heading belongs above a turn on a new day or after an hour's pause. */
export function startsSession(at: number, previous?: number) {
  return previous === undefined || at - previous > HOUR || new Date(at).toDateString() !== new Date(previous).toDateString();
}
