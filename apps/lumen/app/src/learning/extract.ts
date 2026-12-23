import { parseWikilinks } from '../domain/wikilinks';
import { normalized } from '../domain/unicode';

/**
 * Local, model-free reading of what the user wrote in one chat question. Only the user's
 * own words are read: an assistant answer is never taken as a fact about the user.
 * Everything here is pure so it can be tested without a database or a model.
 */

export interface Candidate {
  id: string;
  collectionId: string;
  title: string;
}

export type LearningKind = 'link' | 'fact' | 'concept' | 'clarify';

export interface LinkPayload { sourceId: string; targetId: string; label: string; sentence: string }
export interface FactPayload { text: string; subjects: string[]; unresolved: string[]; explicit: boolean }
export interface ConceptPayload { title: string }
export interface ClarifyPayload { mention: string; options: string[]; with: string[]; label: string; sentence: string }

export type Proposal =
  | { kind: 'link'; key: string; payload: LinkPayload; clear: boolean }
  | { kind: 'fact'; key: string; payload: FactPayload; clear: boolean }
  | { kind: 'concept'; key: string; payload: ConceptPayload; clear: false }
  | { kind: 'clarify'; key: string; payload: ClarifyPayload; clear: false };

export const EXTRACT_LIMITS = {
  question: 2_000,
  candidates: 5_000,
  proposals: 8,
  links: 3,
  options: 6,
  fact: { min: 8, max: 280 },
  concept: { min: 2, max: 80 },
  title: { min: 3, max: 120 },
} as const;

interface Mention {
  title: string;
  ids: string[];
  start: number;
  end: number;
}

const WORD_CHAR = /[\p{L}\p{N}]/u;
const QUESTION_START =
  /^(what|who|whom|whose|which|when|where|why|how|can|could|would|should|do|does|did|is|are|was|were|will|shall|may|might|show|list|find|tell|give|summari[sz]e|explain|compare|ai|gì|sao|tại sao|vì sao|thế nào|như thế nào|bao giờ|khi nào|ở đâu|liệt kê|tìm|tóm tắt|giải thích|so sánh|cho (tôi|mình|em) (biết|xem))(?![\p{L}\p{N}])/iu;
const QUESTION_END = /(\?|(?<![\p{L}\p{N}])(không|chưa|nhỉ|hả|vậy|đâu|gì|nào|sao)[\s.!]*)$/iu;
const EXPLICIT_START = /^((please\s+)?(remember|note|keep in mind)(\s+that)?|(hãy\s+)?(ghi nhớ|nhớ|lưu ý)(\s+(rằng|là))?)(?![\p{L}\p{N}])[\s,:]*/iu;
const FIRST_PERSON = /^(i|i'm|i've|i'd|i'll|my|me|we|we're|we've|our|tôi|mình|tớ|em|của tôi|chúng tôi|chúng mình)(?![\p{L}\p{N}'])/iu;
const JOINERS = new Set(['and', 'or', 'with', ',', 'và', 'hoặc', 'với', '&']);
const LABEL_TEXT = /^[\p{L}\p{N}' -]+$/u;

const normalise = (text: string) => normalized(text).replace(/\s+/g, ' ').trim();
const lower = (text: string) => normalise(text).toLocaleLowerCase();

export function splitSentences(text: string): string[] {
  return normalise(text.replace(/\r/g, '').replace(/\n+/g, ' . '))
    .split(/(?<=[.!?;])\s+/)
    .map((part) => part.replace(/^[.\s]+/, '').trim())
    .filter((part) => part.length > 0);
}

export function isQuestion(sentence: string): boolean {
  const text = normalise(sentence);
  return QUESTION_END.test(text) || QUESTION_START.test(text);
}

/** "Remember that …" / "Nhớ rằng …": the user asks for it to be kept, without the prefix. */
export function explicitFact(sentence: string): string | null {
  const text = normalise(sentence);
  const match = EXPLICIT_START.exec(text);
  if (!match?.[0].trim()) return null;
  const rest = text.slice(match[0].length).trim();
  return rest.length >= EXTRACT_LIMITS.fact.min ? rest : null;
}

export function isFirstPerson(sentence: string): boolean {
  return FIRST_PERSON.test(normalise(sentence));
}

/** Titles written in the text as whole words, the longest first where they overlap. */
export function findMentions(text: string, candidates: readonly Candidate[]): Mention[] {
  const haystack = lower(text);
  const groups = new Map<string, { title: string; ids: string[] }>();
  for (const candidate of candidates.slice(0, EXTRACT_LIMITS.candidates)) {
    const title = normalise(candidate.title);
    if (title.length < EXTRACT_LIMITS.title.min || title.length > EXTRACT_LIMITS.title.max || !/\p{L}/u.test(title)) continue;
    const key = title.toLocaleLowerCase();
    if (!haystack.includes(key)) continue;
    const group = groups.get(key) ?? { title, ids: [] };
    if (!group.ids.includes(candidate.id)) group.ids.push(candidate.id);
    groups.set(key, group);
  }
  const found: Mention[] = [];
  for (const [key, group] of groups) {
    let from = 0;
    while (from <= haystack.length) {
      const start = haystack.indexOf(key, from);
      if (start < 0) break;
      const end = start + key.length;
      const before = haystack[start - 1];
      const after = haystack[end];
      if ((!before || !WORD_CHAR.test(before)) && (!after || !WORD_CHAR.test(after))) {
        found.push({ title: group.title, ids: group.ids, start, end });
      }
      from = start + 1;
    }
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: Mention[] = [];
  for (const mention of found) {
    if (kept.some((item) => mention.start < item.end && item.start < mention.end)) continue;
    kept.push(mention);
  }
  return kept.sort((a, b) => a.start - b.start);
}

/** The words between two mentions as a relationship label, such as "works at". */
export function betweenLabel(sentence: string, left: Mention, right: Mention): string {
  const text = normalise(sentence).slice(left.end, right.start).trim().replace(/^[,:-]+|[,:-]+$/g, '').trim();
  if (!text || JOINERS.has(text.toLocaleLowerCase()) || !LABEL_TEXT.test(text)) return '';
  const words = text.split(' ');
  if (words.length > 4) return '';
  return text.toLocaleLowerCase().slice(0, 60);
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * Proposals from one question: links between records the user names together in a
 * statement, facts the user states about themselves or asks to keep, records to create
 * for [[links]] and quoted names, and a question back when a name fits several records.
 * `isLinked` keeps pairs that are already connected out.
 */
export function extractLearning(
  question: string,
  candidates: readonly Candidate[],
  isLinked: (a: string, b: string) => boolean
): Proposal[] {
  const text = normalise(question).slice(0, EXTRACT_LIMITS.question);
  const links: Proposal[] = [];
  const facts: Proposal[] = [];
  const clarify: Proposal[] = [];
  const concepts: Proposal[] = [];
  const seen = new Set<string>();
  const add = (list: Proposal[], proposal: Proposal) => {
    const id = `${proposal.kind}:${proposal.key}`;
    if (seen.has(id)) return;
    seen.add(id);
    list.push(proposal);
  };
  const titles = new Set(candidates.map((candidate) => lower(candidate.title)));

  for (const label of parseWikilinks(text)) {
    const title = normalise(label);
    if (titles.has(title.toLocaleLowerCase()) || title.length < EXTRACT_LIMITS.concept.min || title.length > EXTRACT_LIMITS.concept.max) continue;
    add(concepts, { kind: 'concept', key: title.toLocaleLowerCase(), payload: { title }, clear: false });
  }

  for (const sentence of splitSentences(text.replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, '$1'))) {
    if (isQuestion(sentence)) continue;
    const mentions = findMentions(sentence, candidates);
    const clear = mentions.filter((mention) => mention.ids.length === 1);
    const ambiguous = mentions.filter((mention) => mention.ids.length > 1);

    for (let index = 0; index + 1 < clear.length && links.length < EXTRACT_LIMITS.links; index += 1) {
      const left = clear[index] as Mention;
      const right = clear[index + 1] as Mention;
      const [sourceId, targetId] = [left.ids[0] as string, right.ids[0] as string];
      if (sourceId === targetId || isLinked(sourceId, targetId)) continue;
      add(links, {
        kind: 'link', key: pairKey(sourceId, targetId), clear: true,
        payload: { sourceId, targetId, label: betweenLabel(sentence, left, right), sentence: sentence.slice(0, 280) },
      });
    }

    for (const mention of ambiguous) {
      const others = clear.flatMap((item) => item.ids);
      const nearest = clear.find((item) => item.start > mention.end) ?? clear.at(-1);
      const label = nearest
        ? nearest.start > mention.end ? betweenLabel(sentence, mention, nearest) : betweenLabel(sentence, nearest, mention)
        : '';
      add(clarify, {
        kind: 'clarify', key: lower(mention.title), clear: false,
        payload: { mention: mention.title, options: mention.ids.slice(0, EXTRACT_LIMITS.options), with: others, label, sentence: sentence.slice(0, 280) },
      });
    }

    const explicit = explicitFact(sentence);
    const fact = explicit ?? (isFirstPerson(sentence) ? sentence : null);
    if (fact && fact.length >= EXTRACT_LIMITS.fact.min && fact.length <= EXTRACT_LIMITS.fact.max) {
      add(facts, {
        kind: 'fact', key: lower(fact).replace(/[.!;]+$/, ''), clear: Boolean(explicit),
        payload: { text: fact, subjects: [...new Set(clear.flatMap((item) => item.ids))], unresolved: ambiguous.map((item) => item.title), explicit: Boolean(explicit) },
      });
    }

    for (const match of sentence.matchAll(/[“"«]([^”"»]{2,80})[”"»]/g)) {
      const title = normalise(match[1] ?? '');
      if (title.length < EXTRACT_LIMITS.concept.min || titles.has(title.toLocaleLowerCase()) || !/\p{L}/u.test(title)) continue;
      add(concepts, { kind: 'concept', key: title.toLocaleLowerCase(), payload: { title }, clear: false });
    }
  }
  return [...clarify, ...links, ...facts, ...concepts].slice(0, EXTRACT_LIMITS.proposals);
}
