import { holdOf, isRework, lower, says, withoutQuotes } from '../chat-changes/words';
import { normalized } from '../domain/unicode';
import { splitSentences } from '../learning/extract';
import { onlyFrom } from '../web/answer';
import type { Before } from './types';

const sentencesOf = (part: string) => part.split('\n').flatMap((line) => splitSentences(line)).filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));

const words = (list: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
/** Holds for everything that follows, however far away. */
const CONDITION = words('if|unless|whether|suppose|supposing|assuming|imagine|pretend|wish|would|nếu|giả sử|giả như|trừ khi|liệu|ước gì');
/** What a part of a sentence needs to say something by itself. "Don't set A to 1 and B to 2" has none in its second part. */
const VERB = words('set|add|change|make|put|is|are|has|have|write|connect|link|update|use|give|call|name|move|đổi|thêm|đặt|sửa|là|có|ghi|liên kết|nối|cập nhật|điền|chuyển|dùng');
/** "Remove his email" takes nothing back of what was said before it. */
const REMOVES = /^(?:remove|delete|clear|empty|disconnect|unlink|xóa|xoá|bỏ|gỡ|ngắt)(?![\p{L}\p{N}])/iu;
export const AND = /[,;]?\s+(?:and|then|but|và|rồi|nhưng|còn)\s+/iu;
/** "Xong hết", "làm hết đi": all of it, and not that something has run out. */
const ALL = /(?<=(?<!\p{L})xong )hết(?!\p{L})|(?<!\p{L})hết(?= (?:đi|nhé|luôn|giúp)(?!\p{L}))/giu;
/** "Do not add it" begins like a question and is none. */
const denied = (text: string) => holdOf(text.replace(ALL, '').replace(/^\s*(?:please\s+)?do not(?!\p{L})/iu, 'not')) === 'not';

/** Whether a sentence says these words plainly. A "no longer" about one thing leaves what comes after an "and" as it is said. */
function plainly(sentence: string, said: string) {
  if (isRework(sentence)) return false;
  if (!denied(sentence)) return true;
  if (CONDITION.test(sentence)) return false;
  const parts = sentence.split(AND);
  const fine = (part: string) => REMOVES.test(part) || !denied(part);
  // "Remove the link with Mai, then link Linh" says it twice, and the second time it is meant. After a "not" nobody can tell.
  return parts.some((own, at) => says(own, said) && VERB.test(own) && !denied(own) && parts.slice(at + 1).every(fine) && parts.slice(0, at).every((part) => fine(part) || !says(part, said)));
}

/** One sentence of the message, without what it quotes when it is `own`. `clear` is one that the person typed and that says no to nothing. */
export interface Said { text: string; own: boolean; clear: boolean }

/**
 * Everything a message says, the clearest first. Whether a sentence means a change is for the model to say. Its words
 * only decide how a step is shown: what stands in a quote, in a pasted text or next to a "not" is not chosen beforehand.
 */
export function saidIn(message: string, typed: boolean): Said[] {
  const text = normalized(message);
  const own = sentencesOf(withoutQuotes(text)).map((sentence) => ({ text: sentence, own: true, clear: typed && !denied(sentence) && !isRework(sentence) }));
  return [...own, ...sentencesOf(text).map((sentence) => ({ text: sentence, own: false, clear: false }))].toSorted((a, b) => Number(b.clear) - Number(a.clear));
}

/** Where the quote stood. No keyboard writes this. */
const HERE = '\u{E000}';
const NAMED = /\[\[([^[\]\n]{1,300})\]\]|"([^"\n]{1,300})"|“([^“”\n]{1,300})”|„([^„“”\n]{1,300})[“”]|«([^«»\n]{1,300})»/g;
/**
 * Whether these words are a whole quote, as in: call it "Harbor plan". Then they are what is meant, and not somebody else's.
 * What stands around the quote still counts: an email that "is not" this one is no value.
 */
export function quotedWhole(message: string, words: string) {
  const text = normalized(message);
  return [...text.matchAll(NAMED)].some(({ index, 0: quote, ...rest }) => {
    if (![1, 2, 3, 4, 5].some((part) => rest[part] !== undefined && lower(rest[part]) === lower(words))) return false;
    const around = sentencesOf(`${withoutQuotes(text.slice(0, index))}${HERE}${withoutQuotes(text.slice(index + quote.length))}`).find((sentence) => sentence.includes(HERE));
    return !around || plainly(around, HERE);
  });
}

/** Whether the person clearly says these words here. */
export const clearly = ({ text, own, clear }: Said, words: string, typed: boolean) => clear || (typed && own && plainly(text, words));
/** The sentences with these words in them. */
export const saying = <T extends { text: string }>(said: readonly T[], words: string) => said.filter(({ text }) => says(text, words));

/** An answer without its marks for bold, lists and sources, so that a title in it can be compared. Without them, two parts of it do not join to an address. */
export const plainAnswer = (answer: string) => onlyFrom(answer.replace(/ ?\[\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*\]/g, '').replace(/[*`#]+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '').replace(/^[ \t]*(?:[-+•]|\d+[.)])[ \t]+/gm, ''), answer);
/** The sentences of what was said before, the newest first. */
export const saidBefore = (before: readonly Before[]) => before.toReversed().flatMap(({ text, of }) => sentencesOf(of === 'answer' ? plainAnswer(text) : text).map((sentence): Before => ({ text: sentence, of })));
