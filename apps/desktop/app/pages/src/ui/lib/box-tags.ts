import { type SentTag, TAGS_MOST, type TagUsed } from '../../chat-tags/sent';
import type { ChatTag } from '../../chat-tags/types';
import type { ChatTurn } from '../../chat/types';
import { shorten } from '../../domain/plain-text';
import type { ChatScope } from '../../chat/types';
import { splitQuestion } from '../components/conversation-text';
import { inScope, limitsKey } from './tag-scope';

/**
 * What a person chose for the question in a box. With a `label` its words stand in the text behind an @, and it counts
 * only as long as they do, so deleting and undoing need nothing else. Without one it only stands above the box.
 */
export type BoxTag = ChatTag & {
  label?: string;
  /** Of a record: its dataset when it was chosen. */
  dataset?: string;
  /** The limits for which the box said that this one is outside of them, when it was sent. For others the person has to read it again. */
  told?: string;
};
/** What "Chat about this" put above the box: a record without words. It goes as the page of the question, by the rules for that. */
export const isAbout = ({ type, label }: BoxTag) => type === 'record' && label === undefined;
export interface Place { tag: BoxTag; start: number; end: number }

const LABEL = 60;
/** The most of a text that is read as a name behind an @. */
const NAME = 60;
/** What may stand before an @. A letter there is an email address. */
const opens = (text: string, at: number) => at === 0 || /[\s([{"'“‘«<>/,;:–—-]/u.test(text[at - 1]!);
const goesOn = (text: string, at: number) => /^[\p{L}\p{N}\p{M}_]/u.test(text.slice(at, at + 2));

export const sameItem = (a: ChatTag, b: ChatTag) => a.type === b.type && a.id === b.id && ('field' in a ? a.field : undefined) === ('field' in b ? b.field : undefined);

/** First what nobody sees and that still belongs there: what joins or parts letters inside a word, and what holds an emoji together. */
// oxlint-disable-next-line no-misleading-character-class -- Every entry is one code point or a range of them, none is a pair.
const UNSEEN = /((?<=[\p{L}\p{M}])[\u200C\u200D](?=[\p{L}\p{M}])|(?<=\p{Extended_Pictographic}[\uFE0F\u{1F3FB}-\u{1F3FF}]?)\u200D(?=\p{Extended_Pictographic})|(?<=\p{Extended_Pictographic})\uFE0F|(?<=[#*\d])\uFE0F(?=\u20E3))|(?![\p{Cc}\u3164\uFFA0])[\p{C}\p{Default_Ignorable_Code_Point}]/gu;
/** A name as it is shown: one line, without letters nobody can see or that turn the writing around. Empty when nothing is left. */
export const tidyName = (name: string) => name.normalize('NFC').replace(UNSEEN, '$1').replace(/[\s\p{Cc}\u2800\u3164\uFFA0]+/gu, ' ').trim();

/** Letters of other alphabets that look like Latin ones. */
const LOOKS = new Map([...'аеорсухіјѕһԁԛԝАВЕКМНОРСТХУІЈЅαορνΑΒΕΖΗΙΚΜΝΟΡΤΥΧ'].map((letter, at) => [letter, 'aeopcyxijshdqwABEKMHOPCTXYIJSaopvABEZHIKMNOPTYX'[at]!]));
/** Two names with the same form look the same, whatever letters they are written with. */
const looksOf = (name: string) => tidyName(name).normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\P{ASCII}/gu, (letter) => LOOKS.get(letter) ?? letter);
export const lookAlike = (a: string, b: string) => looksOf(a) === looksOf(b);

/** The words that stand for an item in the text. Two items never have the same, so the words always lead to the right one. */
export function labelFor(name: string, tag: ChatTag, tags: readonly BoxTag[]) {
  const label = shorten(tidyName(name), LABEL);
  const free = (words: string) => !tags.some((other) => other.label !== undefined && lookAlike(other.label, words) && !sameItem(other, tag));
  for (let n = 1; ; n++) {
    const words = n === 1 ? label : `${label} (${n})`;
    if (free(words)) return words;
  }
}

/** Both lists. Where the same words already stand for something else, the newcomer keeps its place above the box only. */
export function joinTags(tags: readonly BoxTag[], more: readonly BoxTag[]): BoxTag[] {
  const all = [...tags];
  for (const tag of more) {
    const taken = all.some((other) => other.label !== undefined && other.label === tag.label && !sameItem(other, tag));
    const { label, ...bare } = tag;
    const next: BoxTag = taken ? bare : tag;
    if (!all.some((other) => sameItem(other, next) && other.label === next.label)) all.push(next);
  }
  return all;
}

/** The words and tags of a text that is written to one with other tags. Where a name stands for something else there, it gets a number. */
export function besideTags(text: string, tags: readonly BoxTag[], others: readonly BoxTag[]): { text: string; tags: BoxTag[] } {
  const all = [...others, ...tags];
  const fresh = new Map(tags.map((tag): [BoxTag, BoxTag] => {
    const label = tag.label !== undefined && others.some((other) => other.label !== undefined && !sameItem(other, tag) && lookAlike(other.label, tag.label!)) ? labelFor(tag.label, tag, all) : tag.label;
    const next = label === tag.label ? tag : { ...tag, label };
    all.push(next);
    return [tag, next];
  }));
  return { text: placesOf(text, tags).reduceRight((left, { tag, start, end }) => `${left.slice(0, start)}@${fresh.get(tag)!.label}${left.slice(end)}`, text), tags: [...fresh.values()] };
}

/** Where the words of tags stand in a text, in their order. The longest name wins where one begins like another. */
export function placesOf(text: string, tags: readonly BoxTag[]): Place[] {
  const named = tags.filter((tag) => tag.label).sort((a, b) => b.label!.length - a.label!.length);
  const places: Place[] = [];
  if (!named.length) return places;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    if (!opens(text, at)) continue;
    const tag = named.find(({ label }) => text.startsWith(label!, at + 1) && !goesOn(text, at + 1 + label!.length));
    if (!tag) continue;
    const end = at + 1 + tag.label!.length;
    places.push({ tag, start: at, end });
    at = end - 1;
  }
  return places;
}

/** The tags that count for this text. */
export function usedTags(text: string, tags: readonly BoxTag[] = []): BoxTag[] {
  const placed = new Set(placesOf(text, tags).map(({ tag }) => tag));
  return tags.filter((tag) => tag.label === undefined || placed.has(tag));
}

/** Each item once. */
export const itemsOf = (tags: readonly BoxTag[]) => tags.filter((tag, index) => tags.findIndex((other) => sameItem(other, tag)) === index);

/** Takes an item out of a text: its words stay, as words. */
export function withoutTag(text: string, tags: readonly BoxTag[], gone: ChatTag) {
  const starts = placesOf(text, tags).filter(({ tag }) => sameItem(tag, gone)).map(({ start }) => start);
  return { text: starts.reduceRight((left, start) => left.slice(0, start) + left.slice(start + 1), text), tags: tags.filter((tag) => !sameItem(tag, gone)) };
}

/** The tags of a question that is sent now, with what the box said of them for these limits. */
export const toldTags = (tags: readonly BoxTag[], shown: readonly { tag: BoxTag; outside: boolean }[], scope: ChatScope | undefined) =>
  tags.map(({ told: _, ...tag }): BoxTag => shown.some((item) => item.outside && sameItem(item.tag, tag)) ? { ...tag, told: limitsKey(scope) } : tag);
/** Whether something is outside of these limits and the box did not say so for them. What the box is about has the rules of a page. */
export const untold = (tags: readonly BoxTag[] | undefined, scope: ChatScope | undefined) =>
  Boolean(tags?.some((tag) => !isAbout(tag) && !inScope(scope, tag, tag.dataset) && tag.told !== limitsKey(scope)));

/** The tags of @ as they are sent: ids, where their words stand in the whole question, and which the box had shown as outside. Words in a quote are not the person's own. */
export function sentTags(question: string, tags: readonly BoxTag[], scope?: ChatScope): SentTag[] {
  const own = splitQuestion(question).text;
  const before = question.length - own.length;
  const limits = limitsKey(scope);
  const bare = ({ label, dataset, told, ...tag }: BoxTag): SentTag => limits && told === limits ? { ...tag, outside: true } : tag;
  const places = placesOf(own, tags);
  const placed = places.map(({ tag, start, end }): SentTag => ({ ...bare(tag), at: [start + before, end + before] }));
  const above = itemsOf(tags.filter((tag) => tag.label === undefined && !isAbout(tag) && !places.some((place) => sameItem(place.tag, tag)))).map(bare);
  const all = [...above, ...placed];
  // Every item goes before the same one is named again.
  const again = (tag: SentTag, index: number) => all.findIndex((other) => sameItem(other, tag)) !== index;
  const kept = new Set([...all.filter((tag, index) => !again(tag, index)), ...all.filter(again)].slice(0, TAGS_MOST));
  return all.filter((tag) => kept.has(tag));
}

/** The words of a stored tag, when they still stand where they did. */
export function wordsAt(question: string, at: TagUsed['at']) {
  const words = at && question.slice(...at);
  return words && words.length > 1 && words.startsWith('@') ? words : undefined;
}

/** Stands for the id of something deleted for good, which is not kept anywhere. */
const DELETED = 'deleted';
/** The tags of a stored question for the box. One that was deleted since comes back without its words, so nobody asks without it unnoticed. */
export function tagsBack(question: string, used: readonly TagUsed[] = []): BoxTag[] {
  return joinTags([], used.map(({ type, id = DELETED, title, at, collectionId }): BoxTag => title === undefined ? { type, id }
    : { type, id, ...(wordsAt(question, at) ? { label: wordsAt(question, at)!.slice(1) } : {}), ...(collectionId ? { dataset: collectionId } : {}) }));
}

/** The tags of a question that Lumen is still answering, for a page that was not there when it was sent. */
export const tagsAlong = (question: string, tags: readonly SentTag[]): BoxTag[] =>
  joinTags([], tags.map(({ at, outside, ...tag }): BoxTag => { const words = wordsAt(question, at); return words ? { ...tag, label: words.slice(1) } : tag; }));

/** After records were deleted for good: their names go. The mark stays with words that were about them, and goes with an empty box. */
export const withoutNames = (tags: readonly BoxTag[], records: readonly string[], words: string): BoxTag[] =>
  joinTags([], words.trim() ? tags.map((tag) => records.includes(tag.id) ? { type: tag.type, id: tag.id } : tag) : tags.filter(({ id }) => !records.includes(id)));

/** The name that is being written behind an @ right before the caret. Not in an email address, and not in a tag that is there already. */
export function mentionAt(text: string, caret: number, tags: readonly BoxTag[]): { start: number; query: string } | undefined {
  const start = text.lastIndexOf('@', caret - 1);
  if (caret < 1 || start < 0 || !opens(text, start)) return undefined;
  const query = text.slice(start + 1, caret);
  if (query.length > NAME || /^\s|\n/.test(query)) return undefined;
  return placesOf(text, tags).some((place) => place.start === start && place.end <= caret) ? undefined : { start, query };
}

/** The last words that were copied from a question box, with their tags. Only the same words bring them back, so nothing from elsewhere can. */
let copied: { text: string; tags: BoxTag[] } | undefined;
export function copyTags(text: string, from: number, to: number, tags: readonly BoxTag[]) {
  const inside = placesOf(text, tags).filter(({ start, end }) => start >= from && end <= to).map(({ tag }) => tag);
  copied = inside.length ? { text: text.slice(from, to), tags: inside } : undefined;
}
export const copiedTags = (text: string) => copied && copied.text === text.replace(/\r\n?/g, '\n') ? copied.tags : undefined;
/** After records were deleted for good. */
export const forgetCopied = () => { copied = undefined; };

/**
 * Whether a question goes out again only from the box, which says what the person has to know first: something tagged is
 * outside of the chat's limits by now, or another model than before gets the text of a tagged chat.
 */
export const againFromBox = ({ tags, provider, model }: { tags?: readonly Pick<TagUsed, 'type' | 'ended'>[]; provider?: string; model?: string }, to: { provider?: string; model?: string }) =>
  Boolean(tags?.some(({ type, ended }) => ended || (type === 'chat' && (provider !== to.provider || model !== to.model))));

/** Whether the box still has to say that earlier tags ended: not once the person chose all of them again. */
export function tagsEnded(turns: readonly Pick<ChatTurn, 'activity' | 'tags'>[], box: readonly { tag: ChatTag }[]) {
  if (!turns.at(-1)?.activity?.tagsEnded) return false;
  const ended = turns.flatMap(({ tags }) => tags?.filter((tag) => tag.ended) ?? []);
  return !ended.length || ended.some(({ type, id }) => !box.some(({ tag }) => tag.type === type && tag.id === id));
}
