import { z } from 'zod';
import { keepSchema } from '../chat-changes/added-since';
import { undoEntries } from '../chat-changes/undo-created';
import { HistoryStore } from '../data/history';
import { RELATIONSHIP_LABEL_MAX, type RelationshipStore } from '../db/relationships';
import type { Store, StoredRecord } from '../db/store';
import type { GenerationService } from '../generate/service';
import type { EmbeddingService } from '../embeddings/service';
import { changeOne } from '../domain/repeat-records';
import { LumenError } from '../errors';
import type { Autopilot } from '../mind/autopilot';
import type { ModelChoices } from '../models/choices';
import { Ideas } from '../review/ideas';
import { versionOf } from './advice';
import { Advisor } from './advisor';
import { canLink, localDay, readFacts, TASKS } from './facts';
import { fewInsights, insightHome, readInsights } from './insights';
import { type Answer, GuidanceMemory } from './memory';
import type { Apply, Guidance, Undo } from './types';
import { asWritten } from '../secrets/hidden';

const EVENTS = 'default-events';

const id = z.string().min(1).max(100);
const key = z.string().min(1).max(200);
const keys = z.array(key).max(50).optional();
export const applySchema = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('task'), title: z.string().trim().min(1).max(2_000), details: z.string().max(4_000).optional(), due: z.iso.date().optional(), repeat: z.string().min(1).max(500).optional(), keys }),
  z.strictObject({ do: z.literal('again'), like: id, title: z.string().trim().min(1).max(2_000), repeat: z.string().min(1).max(500), keys }),
  z.strictObject({ do: z.literal('set'), record: id, field: z.string().min(1).max(40), value: z.union([z.string().max(200), z.boolean()]), keys }),
  z.strictObject({ do: z.literal('link'), target: id, label: z.string().max(RELATIONSHIP_LABEL_MAX).optional(), keys }),
  z.strictObject({ do: z.literal('repeat'), record: id, act: z.enum(['skip', 'move']), at: z.iso.date(), to: z.iso.date().optional(), keys }),
  z.strictObject({ do: z.literal('review'), key }),
]);
export const generateSchema = z.strictObject({
  provider: z.string().min(1).max(100), model: z.string().min(1).max(200), place: z.enum(['device', 'network', 'cloud']).optional(),
  locale: z.enum(['en', 'vi']), auto: z.boolean().optional(),
  /** Picked for this record and this time, instead of the saved model. */
  own: z.boolean().optional(),
}).refine((value) => !value.own || (value.place && !value.auto));
export const undoSchema = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('task'), task: id, link: id, keep: keepSchema.optional(), keys }),
  z.strictObject({ do: z.literal('set'), record: id, version: z.int(), expect: z.int(), keys }),
  z.strictObject({ do: z.literal('link'), link: id, revision: z.int(), keys }),
  z.strictObject({ do: z.literal('review'), key, undo: z.array(z.string().max(200)).length(1) }),
]);

interface Services {
  store: Store; relationships: RelationshipStore; mind: Autopilot; generation: GenerationService; embeddings: EmbeddingService;
  choices: ModelChoices;
  busyMs?: number;
  now?: () => number;
}

/** What to do next with one record, what is worth knowing about it, and what the person answered. */
export class GuidanceService {
  private readonly store: Store;
  /** Asks the chosen model, only when it may. */
  readonly advisor: Advisor;
  private readonly memory: GuidanceMemory;
  private readonly history: HistoryStore;
  private readonly now: () => number;

  constructor(private readonly services: Services) {
    this.store = services.store;
    this.memory = new GuidanceMemory(services.store);
    this.advisor = new Advisor(services, this.memory);
    this.history = new HistoryStore(services.store);
    this.now = services.now ?? Date.now;
  }

  /** Reads only. No model is called for this. */
  read(recordId: string): Guidance {
    const { record, context, questions } = this.look(recordId);
    const { facts, finished, around } = context;
    const { answers } = this.memory.read(recordId);
    const answered = new Set(answers.map((answer) => answer.key));
    return { ...this.insights(record, finished ? null : around, answers), finished, facts: facts.filter((fact) => !answered.has(fact.key)), questions, ids: [recordId, ...around.slice(0, 30)], ai: this.advisor.state(record, context) };
  }

  /** An answer to an insight is kept with the record it is about, so it counts on every record that would show it. */
  private insights(record: StoredRecord, around: string[] | null, own: Answer[]): Pick<Guidance, 'insights' | 'away'> {
    if (!around) return { insights: [], away: [] };
    const answers = new Map([[record.id, own]]);
    const answer = (key: string) => {
      const id = insightHome(key)!;
      if (!answers.has(id)) answers.set(id, this.memory.read(id).answers);
      return answers.get(id)!.find((given) => given.key === key);
    };
    const all = readInsights(this.store, record, around, this.now());
    return {
      insights: fewInsights(all.filter(({ key, state }) => !answer(key) && !answer(state))),
      // One that became a task is hidden too, but nobody dismissed it.
      away: all.map(({ key }) => key).filter((key) => { const given = answer(key); return given && !given.yes; }),
    };
  }

  /** Splits answers by the record that keeps them. One that is not there any more refuses all of them. */
  private kept(recordId: string, items: Answer[], keep: (id: string, items: Answer[]) => void) {
    for (const [id, group] of Map.groupBy(items, ({ key }) => insightHome(key) ?? recordId)) {
      if (id !== recordId) this.store.getRecord(id);
      keep(id, group);
    }
  }
  private answer(recordId: string, items: Answer[]) { this.kept(recordId, items, (id, group) => this.memory.answer(id, group)); }
  private restore(recordId: string, given: string[]) {
    this.kept(recordId, given.map((item) => ({ key: item })), (id, group) => this.memory.restore(id, group.map((item) => item.key)));
  }

  private look(recordId: string) {
    const { store, services } = this;
    const now = this.now();
    const record = store.getRecord(recordId);
    const { questions, ...found } = readFacts({ ...services, review: services.mind.review }, record, now);
    return { record, questions, context: { ...found, today: localDay(now), linkable: canLink(store, services.relationships, recordId) } };
  }

  /**
   * Asks the model the person was shown. `auto` is a record that was only opened, and asks only when background AI may.
   * `own` is a model they picked for this time: it is checked here and changes no saved choice.
   */
  async generate(recordId: string, shown: z.infer<typeof generateSchema>) {
    const { provider, model, place, own } = shown;
    const picked = own && place ? await this.services.choices.check({ provider, model, place }) : null;
    const { record, context } = this.look(recordId);
    this.advisor.start(record, context, shown, picked);
  }

  /** "Not now". A link waiting for review is turned down on the graph as well. */
  dismiss(recordId: string, given: string[], restore = false) {
    this.store.getRecord(recordId);
    this.store.db.transaction(() => {
      const known = this.store.db.query('SELECT 1 FROM mind_ideas WHERE id = ?');
      const ideas = given.filter((item) => known.get(item));
      const rest = given.filter((item) => !ideas.includes(item));
      if (ideas.length) this.services.mind.review.change({ action: restore ? 'restore' : 'dismiss', keys: ideas });
      if (restore) this.restore(recordId, rest);
      else this.answer(recordId, rest.map((item) => ({ key: item })));
    }).immediate();
  }

  /** Does what the person accepted, all of it or nothing, and says how to take it back. */
  apply(recordId: string, input: Apply): Undo | null {
    const before = versionOf(this.store.getRecord(recordId).data);
    return this.store.db.transaction(() => {
      const undo = this.carryOut(recordId, input);
      if (input.do === 'set' && input.keys?.some((item) => item.startsWith('ai:'))) this.follow(recordId, before);
      if (input.do !== 'review') this.answer(recordId, (input.keys ?? []).map((item) => ({ key: item, yes: true })));
      return undo;
    }).immediate();
  }

  private follow(recordId: string, before: string) {
    this.memory.follow(recordId, before, versionOf(this.store.getRecord(recordId).data));
  }

  private carryOut(recordId: string, input: Apply): Undo | null {
    const { store, history, services: { relationships, mind: { review } } } = this;
    if (input.do === 'review') {
      const { undo } = review.change({ action: 'apply', keys: [input.key] });
      return undo ? { do: 'review', key: input.key, undo: undo.keys } : null;
    }
    if (input.do === 'task' || input.do === 'again') {
      const task = input.do === 'again' ? this.again(input) : store.createRecords(TASKS, [{ title: input.title, details: input.details ?? '', status: 'todo', due_date: input.due ?? null, ...(input.repeat && { repeat: input.repeat }) }])[0]!;
      const { relationship } = relationships.create({ sourceId: task.id, targetId: recordId, origin: 'suggestion', originRef: 'app' });
      return { do: 'task', task: task.id, link: relationship.id, keys: input.keys };
    }
    if (input.do === 'link') {
      const { relationship, created } = relationships.create({ sourceId: recordId, targetId: input.target, label: input.label, origin: 'suggestion', originRef: 'app' });
      return created ? { do: 'link', link: relationship.id, revision: relationship.updatedAt, keys: input.keys } : null;
    }
    const record = store.getRecord(input.record);
    const before = history.latest(record.id);
    if (input.do === 'repeat') store.updateRecord(record.id, changeOne(record.collectionId, record.data, input));
    else {
      if (!store.getCollection(record.collectionId).fields.some((field) => field.key === input.field)) throw new LumenError('invalid_request');
      store.updateRecord(record.id, { ...record.data, [input.field]: input.value });
    }
    const after = history.latest(record.id);
    return before && !before.deleted && after ? { do: 'set', record: record.id, version: before.id, expect: after.id, keys: input.keys } : null;
  }

  /** Another event keeps its hours and details. Anything else is something to do. */
  private again({ like, title, repeat }: Extract<Apply, { do: 'again' }>) {
    const { store } = this;
    const record = store.getRecord(like);
    if (record.collectionId !== EVENTS) return store.createRecords(TASKS, [{ title, status: 'todo', repeat }])[0]!;
    return asWritten(() => store.createRecords(EVENTS, [{ ...record.data, title, repeat }])[0]!);
  }

  /** Takes an accepted action back, unless what it made was changed since. A task that got something since stays, and Undo says what that is. */
  undo(recordId: string, input: Undo) {
    const { store, history, services: { relationships, mind: { review } } } = this;
    const before = versionOf(store.getRecord(recordId).data);
    store.db.transaction(() => {
      if (input.do === 'review') {
        review.change({ action: 'undo', keys: input.undo });
        new Ideas(store).move(input.key, 'accepted', 'open');
        return;
      }
      if (input.do === 'set') history.restore(input.record, input.version, true, input.expect);
      else if (input.do === 'link') relationships.remove(input.link, input.revision);
      else {
        // The connection was made with the task. One that a person worded since is theirs. A task that stays keeps it too.
        const link = relationships.find(input.link);
        if (!input.keep && link?.status === 'active' && link.updatedAt === link.createdAt) relationships.remove(link.id);
        // Offered again, it would soon be there twice.
        if (undoEntries(store, relationships, [input.task], input.keep).length) return;
      }
      if (input.do === 'set' && input.keys?.some((item) => item.startsWith('ai:'))) this.follow(recordId, before);
      this.restore(recordId, input.keys ?? []);
    }).immediate();
  }
}
