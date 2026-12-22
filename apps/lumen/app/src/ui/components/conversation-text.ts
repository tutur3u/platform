/** The longest question the chat route accepts, quote included. */
export const QUESTION_LIMIT = 2_000;
const QUOTE_LIMIT = 280;
const HOUR = 3_600_000;

/** Markdown reduced to one line of words, for quotes and previews. */
export function plainText(markdown: string) {
  return markdown
    .replace(/^\s*(?:```|~~~).*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/ ?\[\d{1,3}\]/g, '')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*|~~|`/g, '')
    .replace(/(^|[\s(])\*(\S[^*\n]*?)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The start of a message, cut between words. */
export function excerpt(markdown: string, limit = QUOTE_LIMIT) {
  const text = plainText(markdown);
  const letters = Array.from(text);
  if (letters.length <= limit) return text;
  const cut = letters.slice(0, limit - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > cut.length / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Letters left for the question after the quote it replies to. */
export const questionRoom = (quote?: string) => QUESTION_LIMIT - (quote ? quote.length + 4 : 0);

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

/** The latest earlier turn whose answer holds the quoted words, so the quote can lead back to it. */
export function quotedTurn(turns: readonly { id: string; answer: string }[], before: number, quote: string) {
  const words = quote.replace(/…$/, '');
  if (!words) return undefined;
  for (let index = before - 1; index >= 0; index--) {
    const turn = turns[index];
    if (turn && plainText(turn.answer).includes(words)) return turn.id;
  }
  return undefined;
}

/** Leave room for the reply quote and the space between the draft and transcript. */
export function remainingForTranscript(draft: string, quote?: string) {
  const used = draft.trimEnd().length;
  return Math.max(0, questionRoom(quote) - used - (used ? 1 : 0));
}

export function appendText(draft: string, addition: string, room = QUESTION_LIMIT) {
  const added = addition.trim();
  if (!added) return draft;
  const before = draft.trimEnd();
  return (before ? `${before} ${added}` : added).slice(0, room);
}

/** A time heading belongs above a turn on a new day or after an hour's pause. */
export function startsSession(at: number, previous?: number) {
  return previous === undefined || at - previous > HOUR || new Date(at).toDateString() !== new Date(previous).toDateString();
}
