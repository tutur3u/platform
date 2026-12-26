import { trackActivity } from '../chat/activity';
import type { Given, Recalled } from '../chat/given';
import { linkedOf } from '../chat/linked-choice';
import { withoutOutside } from '../chat/outside-titles';
import { reachOf } from '../chat/scope-links';
import type { ChatObservation } from '../chat/types';
import { recordFor } from '../chat-page/check';
import type { PageNote, PageRef } from '../chat-page/types';
import type { Store } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import { LumenError } from '../errors';
import { agendaFor } from '../generate/ask-agenda';
import { ASK, type AskSource } from '../generate/ask-context';
import { todayWords } from '../generate/ask-now';
import { GenerationService } from '../generate/service';
import type { Generator, Locale } from '../generate/types';
import { organizationLens } from '../profile/lens';
import { redactPieces, redactStoredText } from '../secrets/redact';
import { studioContext } from '../studio/context';
import { SMALL_CONTEXT } from '../studio/builtin';

/** The most of one result. A talk is paid for again with every reply, so results are small. */
export const RESULT = { chars: 12_000, tokens: 9_000, numbers: 200 } as const;
const READER = 'live-talk';

/** What Gemini gets for one lookup, and what has to be kept about it. */
export interface Found {
  text: string;
  /** By the number a record has in the text. */
  records: Map<number, AskSource>;
  given?: Given;
  recalled?: Recalled;
  page?: PageNote;
}

/** What a lookup may read: the chat as it is now, and what the person asked. */
export interface Asked { threadId: string; observed: ChatObservation; question: string; heard: string; locale: Locale }

/** Without keys, and without what a cut left of one. A text that still looks like it holds a key then is not sent at all. */
export function safeText(text: string) {
  const safe = redactStoredText(redactPieces(text));
  if (redactStoredText(safe) !== safe) throw new LumenError('sensitive_content');
  return safe;
}

function shortened(text: string) {
  if (text.length <= RESULT.chars) return text;
  const cut = text.slice(0, RESULT.chars);
  return `${cut.slice(0, Math.max(cut.lastIndexOf('\n'), RESULT.chars / 2))}\n(The rest did not fit.)`;
}

/**
 * Reads records for a talk the way a chat question does. There is no search of its own: `ask` prepares the request it
 * would send to a model, and the model here is this class, which keeps that request and sends nothing. So the chosen
 * datasets, organizations, deleted records, links and facts follow chat's rules, today and after any change to them.
 */
export class RecordReader {
  private readonly service: GenerationService;
  private sent = '';

  constructor(private readonly store: Store, embeddings?: Pick<EmbeddingService, 'rankQuestion'>, private readonly now = Date.now) {
    const reader: Generator = {
      id: READER, label: READER, defaultModel: READER,
      // It is on this computer: nothing leaves here. What goes to Google is decided by the caller, after its own checks.
      local: true,
      ready: async () => true,
      generate: async () => { throw new LumenError('cannot_answer'); },
      room: async () => ({ tokens: RESULT.tokens, chars: RESULT.chars, reply: 0 }),
      prepareText: async () => async ({ messages }) => {
        this.sent = messages.at(-1)?.content ?? '';
        // Each number on a line of its own, so the reply says which record has which number.
        return Array.from({ length: RESULT.numbers }, (_, index) => `${index + 1}: [${index + 1}]`).join('\n');
      },
    };
    // Only the ranking: the service marks its embeddings as busy with an answer, which must stay the chat's own mark.
    const ranking = embeddings && { rankQuestion: embeddings.rankQuestion.bind(embeddings) } as unknown as EmbeddingService;
    this.service = new GenerationService(store, [reader], {}, undefined, ranking);
    this.service.now = now;
  }

  close() { this.service.close(); }

  private async read(request: Omit<Parameters<GenerationService['ask']>[0], 'provider' | 'trace'> & { question: string }, signal: AbortSignal, lead = ''): Promise<Found> {
    const trace = trackActivity('standard', () => {});
    const question = request.question.trim().slice(0, ASK.question);
    const reply = await this.service.ask({ ...request, question, provider: READER, trace }, signal);
    const records = new Map<number, AskSource>();
    for (const line of reply.answer.split('\n')) {
      const match = /^(\d+): \[(\d+)\]$/.exec(line.trim());
      const source = match && reply.sources[Number(match[2]) - 1];
      if (match && source) records.set(Number(match[1]), source);
    }
    // What stands after the records is the question and how to write an answer, which Gemini has its own words for.
    const asked = `\n\nQuestion: ${question}`;
    const end = this.sent.lastIndexOf(asked);
    // Right after the question can stand which field is empty. Without it nothing would say so.
    let text = end < 0 ? this.sent : this.sent.slice(0, end) + (/^\nLooked up by Lumen[^\n]*/.exec(this.sent.slice(end + asked.length))?.[0] ?? '');
    this.sent = '';
    // The chat's own skill and memories stand in the instructions of the talk already.
    if (lead && text.startsWith(lead)) text = text.slice(lead.length);
    const { given, recalled, page } = trace.activity;
    return { text: safeText(shortened(text.trim())), records, given, recalled, page };
  }

  /** What a chat question would find. With `page`, also what the person has in front of them. */
  async search({ threadId, observed, question, heard, locale }: Asked, signal: AbortSignal, page?: PageRef) {
    const lead = studioContext(this.store, threadId, { locale, tokens: SMALL_CONTEXT });
    const found = await this.read({ question, threadId, observed, locale, page }, signal, lead);
    // The question has the words Gemini searches for as well. Only those of the person let the title of a record outside stay.
    const within = found.given?.within;
    return within ? { ...found, text: withoutOutside(this.store, within, heard)(found.text) } : found;
  }

  /** One record in full with what is linked to it. Checked again now, as time has passed since the talk was given it. */
  open({ threadId, observed: { scope }, heard, locale }: Asked, id: string, signal: AbortSignal): Promise<Found> {
    const lens = organizationLens(this.store, heard, undefined, false, heard);
    const record = recordFor(this.store, id, { scope, lens });
    if (typeof record === 'string') throw new LumenError('not_found', 404);
    // Links can lead out of the chosen datasets, or to an organization the question leaves out.
    const links = scope.kind === 'all' && !lens.named.size;
    const found = this.read({ question: heard || 'What does this record say?', recordIds: [id], expandLinks: links, locale }, signal);
    if (scope.kind !== 'collections' || reachOf(scope, linkedOf(this.store, threadId)) !== 'inside') return found;
    // No link is followed here, so only the text itself can have the title of a record outside.
    const clean = withoutOutside(this.store, scope.ids, heard);
    return found.then(({ given, text, ...rest }) => ({ ...rest, text: clean(text), ...(given ? { given: { ...given, within: scope.ids } } : {}) }));
  }

  /** Late, today and coming up, from the list that goes along with every chat question. */
  due({ threadId, observed: { scope }, heard, locale }: Asked): Found {
    const collections = this.collections(scope);
    const reach = reachOf(scope, linkedOf(this.store, threadId));
    // Whose a task is can be a record from outside of what the chat is limited to.
    const lens = organizationLens(this.store, scope.kind === 'all' ? heard : '', reach === 'all' ? undefined : (id) => typeof recordFor(this.store, id, { scope }) === 'object', false, heard);
    const now = this.now();
    const agenda = agendaFor(this.store, { collections, ids: scope.kind === 'records' ? scope.ids : undefined }, now,
      { most: RESULT.chars, size: (line) => line.length }, locale, lens);
    const records = new Map(agenda.ids.flatMap((id, index) => {
      const source = this.store.links.describe(id);
      return source ? [[index + 1, { ...source, linked: false }] as const] : [];
    }));
    const numbers = new Map([...records].map(([number, { id }]) => [id, number]));
    const lines = agenda.lines((id) => numbers.get(id), () => false).slice(1);
    const { newest } = this.store.db.query("SELECT coalesce(max(created_at), 0) AS newest FROM record_relationships WHERE status = 'active'").get() as { newest: number };
    // Organizations that are only named with a task. An answer can say their name.
    const about = lens.mentioned();
    const clean = reach === 'inside' ? withoutOutside(this.store, collections.map(({ id }) => id), heard) : (text: string) => text;
    return { text: safeText(clean([todayWords(now, locale), ...lines].join('\n'))), records, ...(about.length ? { recalled: { about } } : {}),
      given: { at: now, edges: newest, records: [], named: [...numbers.keys()], start: null, ...(reach === 'inside' ? { within: collections.map(({ id }) => id) } : {}) } };
  }

  /** Names and sizes of the datasets this chat may use. */
  datasets({ observed: { scope } }: Asked): Found {
    const lines = this.collections(scope).map(({ name, count }) => `${JSON.stringify(name)}: ${scope.kind === 'records' ? 'some records' : `${count} records`}`);
    return { text: safeText(shortened(lines.join('\n'))), records: new Map() };
  }

  private collections(scope: ChatObservation['scope']) {
    const all = this.store.listCollections();
    if (scope.kind === 'all') return all;
    const ids = new Set(scope.kind === 'collections' ? scope.ids
      : scope.ids.flatMap((id) => { const record = recordFor(this.store, id, {}); return typeof record === 'string' ? [] : [record.collectionId]; }));
    return all.filter(({ id }) => ids.has(id));
  }
}
