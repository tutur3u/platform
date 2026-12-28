import { recordFor } from '../chat-page/check';
import { withoutOutside } from '../chat/outside-titles';
import { reachOf } from '../chat/scope-links';
import { INCOMING } from '../db/links';
import { RelationshipStore } from '../db/relationships';
import type { Store, StoredRecord } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import { LumenError } from '../errors';
import { changesForAsk } from '../facts/changes';
import { ASK, type AskSource } from '../generate/ask-context';
import { storedVersions } from '../generate/conversation-versions';
import { questionLanguage } from '../generate/ask-totals';
import { wordsInside } from '../generate/in-words';
import { listed } from '../generate/record-line';
import type { AskRequest } from '../generate/ask-request';
import { GenerationService } from '../generate/service';
import type { Generator } from '../generate/types';
import { type OrganizationLens, organizationLens } from '../profile/lens';
import { redactStoredText } from '../secrets/redact';
import { type Asked, type Found, type Had, type LookupLink, type Prepared, RESULT } from './types';

const READER = 'lookup';
/** From the first change to now. */
const ALWAYS = [{ words: '', from: null, until: null, assumed: false }];

/** A text that still looks like it holds a key once keys are hidden is not sent at all. */
export function safeText(text: string) {
  const safe = redactStoredText(text);
  if (redactStoredText(safe) !== safe) throw new LumenError('sensitive_content');
  return safe;
}

/**
 * Reads records for a model that asks for them, the way a question in the chat does. There is no search of its own: `ask`
 * prepares the request it would send, hands over what it chose, and the model here is this class, which sends nothing. So
 * the datasets of the chat, organizations, deleted records, links and facts follow the chat's rules, today and after any
 * change to them.
 */
export class RecordReader {
  private readonly service: GenerationService;

  constructor(private readonly store: Store, embeddings?: Pick<EmbeddingService, 'rankQuestion'>, private readonly now: () => number = Date.now) {
    const reader: Generator = {
      id: READER, label: READER, defaultModel: READER,
      // It is on this computer: nothing leaves here. What goes to a provider is decided by the caller, after its own checks.
      local: true,
      ready: async () => true,
      generate: async () => { throw new LumenError('cannot_answer'); },
      room: async () => ({ tokens: RESULT.tokens, chars: RESULT.chars, reply: 0 }),
      prepareText: async () => async () => 'Nothing is asked here.',
    };
    // Only the ranking: the service marks its embeddings as busy with an answer, which must stay the chat's own mark.
    const ranking = embeddings && { rankQuestion: embeddings.rankQuestion.bind(embeddings) } as unknown as EmbeddingService;
    this.service = new GenerationService(store, [reader], {}, undefined, ranking);
    this.service.now = now;
  }

  close() { this.service.close(); }

  /** For a model. In a chat that is held to its datasets no text gives the title of a record outside, as with the question itself. */
  private safe({ scope, heard, written = heard, chat }: Asked, text: string) {
    return safeText(scope.kind === 'collections' && reachOf(scope, chat?.linked ?? false) === 'inside' ? withoutOutside(this.store, scope.ids, written)(text) : text);
  }

  private async read(asked: Asked, request: Pick<AskRequest, 'question' | 'threadId' | 'observed' | 'linked' | 'collectionIds' | 'recordIds' | 'expandLinks'>, had: Had, signal: AbortSignal): Promise<Found> {
    const { locale, heard, scope } = asked;
    let prepared: Prepared | undefined;
    await this.service.ask({ ...request, locale, provider: READER, lookup: { ...had, heard, found: (value) => { prepared = value; } } }, signal);
    const { records, notes, given, known, numbers, sources, mentioned } = prepared!;
    // Only this answer's own rules say for which dates its facts are told, and how much of a record's history goes along.
    // The model picked it, not the question. So in a chat about some datasets it names nothing from outside with later questions either.
    const kept = given.records.map(({ dated: _dated, changes: _changes, ...record }) => ({ ...record, ...(scope.kind === 'all' ? {} : { page: true as const }) }));
    return { text: this.safe(asked, (records + notes).trim()), given: kept, named: [], known: [...known], numbers, sources, links: [], mentioned };
  }

  /** What a chat question with these words would find, without what the model has already. */
  search(asked: Asked, query: string, had: Had, signal: AbortSignal) {
    // A question about chosen datasets takes along what their records link to. A model that picks its own words could walk far that way, so it stays inside.
    const { scope, chat } = asked;
    const inside = chat ? { threadId: chat.id, observed: chat.observed, ...(chat.linked ? {} : { linked: null }) } : scope.kind === 'collections' ? { collectionIds: scope.ids } : scope.kind === 'records' ? { recordIds: scope.ids } : {};
    return this.read(asked, { question: query.slice(0, 500), ...inside, expandLinks: scope.kind === 'all' }, had, signal);
  }

  /** One record in full with what is linked to it. */
  open(asked: Asked, id: string, had: Had, signal: AbortSignal) {
    const { lens } = this.allowed(asked, id);
    // Links can lead out of the chosen datasets, or to an organization the question leaves out.
    const expandLinks = asked.scope.kind === 'all' && !lens.named.size;
    return this.read(asked, { question: asked.heard.trim().slice(0, ASK.question) || 'What is this?', recordIds: [id], expandLinks }, { ...had, whole: new Map() }, signal);
  }

  /** Everything a record is connected with, by name. Only what this chat may read, and nothing says that there is more. */
  linked(asked: Asked, id: string, had: Had): Found {
    const { record, lens } = this.allowed(asked, id);
    const links: LookupLink[] = [];
    const add = (link: LookupLink) => {
      const other = link.from === id ? link.to : link.from;
      if (other !== id && typeof recordFor(this.store, other, { scope: asked.scope, lens }) === 'object') links.push(link);
    };
    const { fields } = this.store.getCollection(record.collectionId);
    const { outgoing, incoming } = this.store.links.links(id);
    for (const { field, kind, record: other } of outgoing) if (other) add({ from: id, to: other.id, label: kind === 'relation' ? fields.find(({ key }) => key === field)?.label ?? field : 'mentions' });
    for (const { field, kind, record: other } of incoming) add({ from: other.id, to: id, label: kind === 'relation' ? this.store.getCollection(other.collectionId).fields.find(({ key }) => key === field)?.label ?? field : 'mentions' });
    for (const made of new RelationshipStore(this.store.db, this.store.links).forRecord(id)) add({ from: made.sourceId, to: made.targetId, label: made.label, id: made.id, revision: made.updatedAt, by: made.origin });
    const shown = links.slice(0, RESULT.lines);
    const { numbers, sources, number } = this.numbering(had);
    const lines = shown.map(({ from, to, label }) => {
      const other = from === id ? to : from;
      const [name, end] = [this.store.links.describe(other)!, number(other)];
      return `[${number(from)}] -> [${number(to)}] ${JSON.stringify(label)}: [${end}] is ${JSON.stringify(name.title.slice(0, 200))} (collection ${JSON.stringify(this.store.getCollection(name.collectionId).name)})`;
    });
    if (links.length > shown.length) lines.push(`(${incoming.length < INCOMING ? '' : 'at least '}${links.length - shown.length} more connections not shown)`);
    return { text: this.safe(asked, lines.join('\n')), given: [], named: [...new Set(shown.map(({ from, to }) => from === id ? to : from))], known: [], numbers, sources, links: shown, mentioned: [] };
  }

  /** What was written on a record, the newest first. Values the person decided against are left out, as in the chat. */
  history(asked: Asked, id: string, had: Had): Found {
    this.allowed(asked, id);
    const { changes, total } = changesForAsk(this.store, id, ALWAYS, this.now());
    const { numbers, sources, number } = this.numbering(had);
    const text = total ? `[${number(id)}]${listed('changes', wordsInside(changes, questionLanguage(asked.heard, asked.locale)), total)}` : '';
    return { text: this.safe(asked, text), given: [], named: [id], known: [], numbers, sources, links: [], mentioned: [] };
  }

  /** Looked at again now, as time has passed since the model was given it. */
  private allowed(asked: Asked, id: string): { record: StoredRecord; lens: OrganizationLens } {
    const { scope, lens } = this.limits(asked);
    const record = recordFor(this.store, id, { scope, lens });
    if (typeof record === 'string') throw new LumenError('not_found', 404);
    return { record, lens };
  }

  /** What this question may read, as things are now. Only the words of the person say which organizations it leaves out. */
  limits({ scope, heard }: Asked) {
    return { scope, lens: organizationLens(this.store, scope.kind === 'all' ? heard : '', undefined, false, heard) };
  }

  private numbering({ numbers: had }: Had) {
    const numbers = new Map(had);
    const sources: (AskSource | undefined)[] = [];
    let last = Math.max(0, ...had.values());
    const number = (id: string) => {
      const at = numbers.get(id) ?? numbers.set(id, ++last).get(id)!;
      const source = this.store.links.describe(id);
      if (source) sources[at - 1] ??= { ...source, linked: false };
      return at;
    };
    return { numbers, sources, number };
  }
}

export const versionOf = (store: Store, id: string) => storedVersions(store).latest(id);
