import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import type { EmbeddingService } from '../embeddings/service';
import type { RecordData } from '../domain/fields';
import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import type { Logger } from '../logs/logger';
import { localDay } from '../guidance/facts';
import type { Autopilot } from '../mind/autopilot';
import { plain } from '../mind/names';
import { ME } from '../mind/types';
import type { FinderModel } from '../review/types';
import type { HeldHere } from '../workspaces/held';
import { connected } from './connected';
import { readDirect, readOrganization, unlinked } from './direct';
import { type About, evidenceFor, MEANING } from './evidence';
import { find, keyOf } from './find';
import { addressOf, chosenModels, pickedModel } from './models';
import { nameIn, namesOf } from './organizations';
import { ANSWERED, OPTIONS, PREVIOUS, PREVIOUS_ORGANIZATIONS } from './previous';
import { buildRequest, formatOf, readReply, type Request } from './prompt';
import {
  type Answer, type ConnectedList, type Draft, type FillField, fillFields, type FillKind, type FillOptions, type FillState, type Found, isModelField, isOwn, type MadeLink, type ModelField, NEVER_READ, type Organization, type Outcome, type Plan, type ProjectChoice, type Relationship, type Source, type Unlinked,
} from './types';
import { asWritten, checkReturn } from '../secrets/hidden';

const ANSWERS_KEPT = 500;
const SHOWN = 40;
/** Links made with one yes at most. The rest is offered after that. */
const AT_ONCE = 200;
const NEAR_MS = 10 * 60_000;
const BUSY_MS = 2_000;
const BUSY_TRIES = 90;

type Locale = 'en' | 'vi';
type Previous = Partial<Record<FillField, { before: string; filled: string }>>;
interface Services { paused?: boolean; store: Store; relationships: RelationshipStore; generation: GenerationService; mind: Autopilot; embeddings?: Pick<EmbeddingService, 'rankQuestion'>; now?: () => number; busyMs?: number;
  /** Copies the database before the organization of earlier versions moves. */
  backUp?: () => string | null; logger?: Pick<Logger, 'log'> }
/** Whose fields: the person's own, or those of one of their organizations by its record id. */
export type Who = 'me' | (string & {});
const kindOf = (who: Who): FillKind => who === 'me' ? 'me' : 'organization';
/** `erasures` tells whether a record was deleted for good since these were written, and `cleared` when that was last noticed. */
type Drafts = { drafts: Map<FillField, Draft>; outcomes: Map<FillField, Outcome>; erasures: string; cleared: number };
export interface Start { fields: FillField[]; locale: Locale; provider?: string; model?: string; keys?: Partial<Record<ModelField, string>> }

/**
 * Drafts the person's profile and their organizations from their records. A draft is only shown: a field changes when they
 * accept it, and what it said before is kept. Names, roles, people and projects are read from the data. The other fields are written by a model
 * the person chose, one request each. For a model that is not on this computer every request must be one they were
 * shown, down to its exact text.
 */
export class ProfileFill {
  private readonly now: () => number;
  private readonly made = new Map<Who, Drafts>();
  private run: { who: Who; stop: AbortController; progress: NonNullable<FillState['running']>; done: Promise<void> } | null = null;
  private closed = false;
  /** What `store.erasures` was when Lumen started. It outlives a restart, so only another value means something was deleted since. */
  private readonly begun: string;
  /** The requests of the last question the person was shown, and where each would go. One yes uses it up. */
  private asked = new Map<string, string>();
  /** Records close in meaning, kept a while so what is sent is what was shown. */
  private readonly near = new Map<string, { at: number; ids: string[] }>();

  constructor(private readonly services: Services) {
    this.now = services.now ?? Date.now;
    this.begun = services.store.erasures;
    this.organizations.backUp = services.backUp;
    if (services.paused) return;
    if (this.organizations.adopt() === 'failed') services.logger?.log('error', 'app', 'organizations', 'Could not move the organization of an earlier version', { code: this.organizations.problem });
    try { this.organizations.widen(); this.tidy(); } catch { /* A project that is only read is tidied once it can be written. */ }
  }

  /** Lets go of texts kept for undo that belong to an organization which is gone. */
  private tidy() {
    const known = new Set(this.organizations.list().map(({ id }) => id));
    const gone = Object.keys(this.previousOrganizations()).find((id) => !known.has(id));
    if (gone) this.keepPrevious(gone, {});
  }

  /** An organization and the names of all others, so what is said about one is not taken for another. */
  private about(id: string): About {
    return { id, names: namesOf(this.organizations.find(id).data), known: this.organizations.list().map((item) => ({ id: item.id, names: namesOf(item.data).map(plain) })) };
  }

  private get organizations() { return this.services.mind.profiles.organizations; }
  private of(who: Who) {
    const { erasures } = this.services.store;
    const found: Drafts = this.made.get(who) ?? { drafts: new Map(), outcomes: new Map(), erasures, cleared: erasures === this.begun ? 0 : this.now() };
    this.made.set(who, found);
    // A model can use words of a record without naming it as a source, so none of its drafts outlives a deletion for good.
    if (found.erasures !== erasures) {
      for (const [field, { model }] of found.drafts) if (model) {
        found.drafts.delete(field);
        found.outcomes.set(field, { field, reason: 'erased' });
      }
      found.cleared = this.now();
    }
    found.erasures = erasures;
    return found;
  }

  /** Who the person is. The profile's own record counts too, as names written there are links. */
  private person() {
    const { mind, store } = this.services;
    const { record, names } = mind.identity.get();
    // A name of one word can be a nickname, which others have too.
    const called = [record?.title ?? '', this.written('me', 'name'), ...names.filter((name) => name.trim().includes(' '))];
    return { me: record?.id ?? null, names, called, roots: [...(record ? [record.id] : []), ...(store.links.describe(ME) ? [ME] : [])] };
  }

  connected(): ConnectedList {
    const { store, mind } = this.services;
    const items = connected(store, this.person().roots, this.now());
    return { me: mind.identity.get().record, total: items.length, items: items.slice(0, SHOWN) };
  }

  options(): FillOptions {
    return { chats: false, datasets: [], sources: [], ...JSON.parse(this.services.store.getSetting(OPTIONS) ?? '{}') as Partial<FillOptions> };
  }

  configure(change: Partial<FillOptions>) {
    this.services.store.setSetting(OPTIONS, JSON.stringify({ ...this.options(), ...change }));
  }

  /** Leaves one source or a whole dataset out, or lets it back in. One at a time, so two windows never undo each other. */
  leave(key: string, out: boolean) {
    const [list, id] = key.startsWith('dataset:') ? ['datasets' as const, key.slice(8)] : ['sources' as const, key];
    const rest = this.options()[list].filter((item) => item !== id);
    if (out && rest.length >= 2_000) throw new LumenError('limit_reached');
    this.configure({ [list]: out ? [...rest, id] : rest });
  }

  private gone(who: Who) { return who !== 'me' && !this.organizations.list().some(({ id }) => id === who); }

  private current(who: Who, field: FillField) {
    return String((who === 'me' ? this.services.mind.profiles.get('me') : this.organizations.find(who).data)[field] ?? '');
  }
  /** The name a new profile starts with stands for no name. */
  private written(who: Who, field: FillField) { const text = this.current(who, field).trim(); return field === 'name' && text === 'Me' ? '' : text; }
  private write(who: Who, data: RecordData) {
    return who === 'me' ? this.services.mind.profiles.save('me', data) : this.organizations.save(who, data);
  }

  private describe(key: string): Source | null {
    const { store } = this.services;
    const [kind, id] = key.includes(':') ? key.split(':') as ['memory' | 'chat', string] : ['record' as const, key];
    if (kind === 'record') { const record = store.links.describe(id); return record && { key, kind, title: record.title, date: null, record }; }
    const row = store.db.query(kind === 'memory' ? 'SELECT title FROM studio_entries WHERE id = ?' : 'SELECT title FROM chat_threads WHERE id = ?').get(id) as { title: string } | null;
    return row && { key, kind, title: row.title, date: null };
  }

  /** Whether everything a draft or a request rests on is still there and may still be read. */
  private stands(made: Pick<Draft, 'sources'>) {
    const { chats, datasets, sources } = this.options();
    return made.sources.every((source) => source.kind === 'written'
      || (!sources.includes(source.key) && (source.kind !== 'chat' || chats) && this.describe(source.key) !== null
        && (!source.record || ![...NEVER_READ, ...datasets].includes(source.record.collectionId))));
  }

  private previous(who: Who): Previous {
    const { store } = this.services;
    const saved = (who === 'me' ? JSON.parse(store.getSetting(PREVIOUS) ?? '{}') : this.previousOrganizations()[who] ?? {}) as Previous;
    const kept = Object.fromEntries(Object.entries(saved).filter(([field, item]) => item.filled === this.current(who, field as FillField)));
    // Once the person changed a field themselves, the text from before is not needed any more.
    if (Object.keys(kept).length !== Object.keys(saved).length) this.keepPrevious(who, kept);
    return kept;
  }

  private previousOrganizations() { return JSON.parse(this.services.store.getSetting(PREVIOUS_ORGANIZATIONS) ?? '{}') as Record<string, Previous>; }

  private keepPrevious(who: Who, previous: Previous) {
    const { store } = this.services;
    const empty = !Object.keys(previous).length;
    if (who === 'me') { store.setSetting(PREVIOUS, empty ? null : JSON.stringify(previous)); return; }
    // What a deleted organization said is not kept either.
    const known = new Set(this.organizations.list().map(({ id }) => id));
    const all = Object.fromEntries(Object.entries({ ...this.previousOrganizations(), [who]: previous }).filter(([id, item]) => known.has(id) && Object.keys(item).length));
    store.setSetting(PREVIOUS_ORGANIZATIONS, Object.keys(all).length ? JSON.stringify(all) : null);
  }

  /**
   * Lets go of drafts that rest on something gone. What is read from the data costs nothing to read again, so it is once the
   * field says something else.
   */
  private refresh(who: Who) {
    const { drafts } = this.of(who);
    for (const [field, draft] of drafts) {
      if (!this.stands(draft)) { drafts.delete(field); continue; }
      if (isModelField(field, kindOf(who)) || draft.before.trim() === this.current(who, field).trim()) continue;
      drafts.delete(field);
      this.read(who, field, draft.at);
    }
  }

  state(who: Who = 'me'): FillState {
    const { store, generation } = this.services;
    // Nothing is said any more about an organization that is gone.
    if (this.gone(who)) { this.made.delete(who); throw new LumenError('not_found', 404); }
    const { drafts, outcomes } = this.of(who);
    this.refresh(who);
    const options = this.options();
    const previous = this.previous(who);
    const fields = fillFields(kindOf(who));
    return {
      models: chosenModels(store, generation),
      options: { chats: options.chats, datasets: options.datasets, sources: options.sources.flatMap((key) => this.describe(key) ?? []) },
      running: this.run?.who === who ? { ...this.run.progress } : null,
      drafts: fields.flatMap((field) => drafts.get(field) ?? []),
      outcomes: fields.flatMap((field) => outcomes.get(field) ?? []),
      undo: fields.flatMap((field) => previous[field] ? [{ field, before: previous[field].before }] : []),
    };
  }

  /** Fill in while it runs, and drafts without an answer. Both live in memory only, and a model may have been paid for them. */
  held(): HeldHere[] {
    const waiting = [...this.made.keys()].filter((who) => {
      if (this.gone(who)) return false;
      this.refresh(who);
      return this.of(who).drafts.size > 0;
    });
    return [
      ...(this.run ? [{ why: 'filling' as const, organization: this.run.who !== 'me' }] : []),
      ...waiting.map((who) => ({ why: 'drafts' as const, organization: who !== 'me' })),
    ];
  }

  private model({ provider, model }: Pick<Start, 'provider' | 'model'>): FinderModel | null {
    const { store, generation } = this.services;
    const models = chosenModels(store, generation);
    if (!provider) return models[0] ?? null;
    const found = models.find((item) => item.provider === provider && item.model === model) ?? pickedModel(store, generation, provider, model ?? '');
    if (!found) throw new LumenError('suggest_model_changed', 409);
    return found;
  }

  private async closest(who: Who, field: ModelField, locale: Locale, signal?: AbortSignal) {
    const { embeddings } = this.services;
    const key = `${locale} ${field}`;
    const kept = this.near.get(key);
    // An organization is found by its links and its name, never by what only sounds like it.
    if (who !== 'me' || field === 'preferences' || field === 'role' || !embeddings) return [];
    if (kept && this.now() - kept.at < NEAR_MS) return kept.ids;
    const ids = await embeddings.rankQuestion(MEANING[locale][field], null, 24, signal);
    this.near.set(key, { at: this.now(), ids });
    return ids;
  }

  private async request(who: Who, field: ModelField, locale: Locale, signal?: AbortSignal): Promise<Request | null> {
    const { store, mind } = this.services;
    const near = await this.closest(who, field, locale, signal);
    const { me, names, roots } = this.person();
    const now = this.now();
    const shared = { store, field, options: this.options(), now, me, roots, near };
    const request = { kind: kindOf(who), field, current: this.written(who, field), today: localDay(now), locale };
    if (who === 'me') {
      return buildRequest({ ...request, evidence: evidenceFor(shared), names, name: this.written('me', 'name') || mind.identity.get().record?.title || '' });
    }
    const organization = this.about(who);
    const client = !isOwn(this.organizations.find(who));
    const [name = '', ...others] = organization.names;
    return buildRequest({ ...request, evidence: evidenceFor({ ...shared, organization }), name, names: others, client });
  }

  /** Those of these fields a model drafts. Refuses a field that is not one of theirs. */
  private drafted(who: Who, fields: readonly FillField[]) {
    const kind = kindOf(who);
    if (fields.some((field) => !fillFields(kind).includes(field))) throw new LumenError('invalid_request');
    return fields.filter((field) => isModelField(field, kind));
  }

  /** What a model would be sent, without sending anything. */
  async plan(who: Who, input: Start, signal?: AbortSignal): Promise<Plan> {
    const model = this.model(input);
    if (!model) throw new LumenError('suggest_no_model', 409);
    const plan: Plan = { model, fields: [], outcomes: [] };
    for (const field of this.drafted(who, input.fields)) {
      const request = await this.request(who, field, input.locale, signal);
      if (request) plan.fields.push({ field, key: request.key, sources: request.sources });
      else {
        plan.outcomes.push({ field, reason: 'none' });
        this.of(who).outcomes.set(field, { field, reason: 'none' });
      }
    }
    this.asked = new Map(plan.fields.map(({ field, key }) => [[who, field, key].join(' '), this.goal(model)]));
    return plan;
  }

  /** Which model a request goes to, and where that is. */
  private goal({ provider, model }: FinderModel) { return JSON.stringify([provider, model, addressOf(this.services.store, provider)]); }

  start(who: Who, input: Start) {
    if (this.closed) throw new LumenError('generation_failed', 503);
    if (this.run) throw new LumenError('profile_running', 409);
    if (who !== 'me') this.organizations.find(who);
    const written = this.drafted(who, input.fields);
    const model = written.length ? this.model(input) : null;
    const keys = input.keys ?? {};
    // Nothing leaves this computer that the person was not shown first.
    const goal = model && this.goal(model);
    if (model && model.place !== 'device') {
      const shown = written.map((field) => [who, field, keys[field]].join(' '));
      if (shown.some((key) => this.asked.get(key) !== goal)) throw new LumenError('profile_confirm', 409);
      for (const key of shown) this.asked.delete(key);
    }
    const { drafts, outcomes } = this.of(who);
    for (const field of input.fields) { drafts.delete(field); outcomes.delete(field); }
    for (const field of input.fields) if (!isModelField(field, kindOf(who))) this.read(who, field);
    if (!written.length) return;
    if (!model) { for (const field of written) outcomes.set(field, { field, reason: 'model' }); return; }
    const stop = new AbortController();
    const progress = { field: written[0]!, done: 0, total: written.length };
    const done = Bun.sleep(0).then(async () => {
      for (const field of written) {
        if (stop.signal.aborted) return;
        progress.field = field;
        await this.ask(who, field, model, input.locale, keys[field] ? { key: keys[field], goal: goal! } : undefined, stop.signal);
        progress.done += 1;
      }
    }).finally(() => { this.run = null; });
    this.run = { who, stop, progress, done };
  }

  private read(who: Who, field: FillField, at?: number) {
    const { me, roots, called } = this.person();
    const shared = { store: this.services.store, options: this.options(), current: this.written(who, field), called };
    if (who === 'me' ? !me : field === 'my_role' && !me) { this.of(who).outcomes.set(field, { field, reason: 'contact' }); return; }
    this.keep(who, field, who === 'me'
      ? field === 'name' || field === 'role' || field === 'people' ? readDirect(field, { ...shared, me: me!, roots }) : null
      : field === 'my_role' || field === 'people' || field === 'projects' ? readOrganization(field, { ...shared, me, organization: this.about(who) }) : null, { at });
  }

  private keep(who: Who, field: FillField, found: { text: string; sources: Source[] } | null, { before = this.current(who, field), at = this.now(), ...rest }: Partial<Pick<Draft, 'before' | 'at' | 'model' | 'part'>> = {}) {
    const { drafts, outcomes } = this.of(who);
    const text = found?.text.trim() ?? '';
    if (!found || !text) outcomes.set(field, { field, reason: 'little' });
    else if (text === this.written(who, field)) outcomes.set(field, { field, reason: 'same' });
    else drafts.set(field, { field, text, before, sources: found.sources, at, ...rest });
  }

  private async ask(who: Who, field: ModelField, model: FinderModel, locale: Locale, agreed: { key: string; goal: string } | undefined, signal: AbortSignal) {
    const { outcomes } = this.of(who);
    let sent = false;
    try {
      const { generation, store } = this.services;
      let { erasures } = store;
      const text = await this.patiently(async () => {
        // Built again right before it is sent, so a record deleted or left out in the meantime stays here.
        ({ erasures } = store);
        const request = await this.request(who, field, locale, signal);
        signal.throwIfAborted();
        if (!request) return { reason: 'none' as const };
        // The model's address can change while a run goes on.
        const now = this.model(model)!;
        if (now.place !== 'device' && (request.key !== agreed?.key || this.goal(now) !== agreed.goal)) return { reason: 'changed' as const };
        // The system can ask for the saved key for minutes. Another model can be chosen meanwhile, and what was deleted, put in the
        // trash or left out by then leaves the request, by building it again.
        const still = () => {
          const chosen = this.model(model)!;
          if (chosen.place !== 'device' && this.goal(chosen) !== agreed?.goal) throw new LumenError('suggest_model_changed', 409);
          if (erasures !== store.erasures || this.gone(who) || !this.stands(request)) throw new LumenError('generation_busy', 409);
        };
        const reply = await generation.workspaceText({ provider: model.provider, model: model.model, operation: 'process', background: true, asks: true, still,
          // Told about every request that went out, also one that was stopped. On this computer it can go out again.
          charged: () => { sent = now.place !== 'device'; },
          system: request.system, prompt: request.prompt, format: formatOf(field) }, signal);
        return { request, reply: reply.text };
      }, signal, () => !sent);
      signal.throwIfAborted();
      if (erasures !== store.erasures) { outcomes.set(field, { field, reason: 'erased' }); return; }
      if ('reason' in text) { outcomes.set(field, { field, reason: text.reason! }); return; }
      const found = readReply(text.reply, text.request);
      if (!found) throw new LumenError('mind_reply', 502);
      if (found.text && !found.fresh) outcomes.set(field, { field, reason: 'same' });
      else this.keep(who, field, found, { model: model.model, before: text.request.before, ...(text.request.part && { part: true }) });
    } catch (error) {
      if (signal.aborted) return;
      if (sent && error instanceof LumenError && error.code === 'generation_busy') { outcomes.set(field, { field, reason: 'interrupted' }); return; }
      outcomes.set(field, { field, reason: 'failed', error: error instanceof LumenError ? error.code : 'generation_failed' });
    }
  }

  /** Gives way to a question the person is asking, then tries again. One yes sends a text away from this computer once, so what was sent is not. */
  private async patiently<T>(work: () => Promise<T>, signal: AbortSignal, again: () => boolean) {
    for (let attempt = 1; ; attempt += 1) {
      try { return await work(); } catch (error) {
        if (!again() || attempt >= BUSY_TRIES || !(error instanceof LumenError) || error.code !== 'generation_busy') throw error;
        await Bun.sleep(this.services.busyMs ?? BUSY_MS);
        signal.throwIfAborted();
      }
    }
  }

  /**
   * Saves drafts the person accepted, as they edited them. Refuses when a field says something else than what they saw, and
   * when a draft made from another text would take away what the field says now. So does a draft that a deletion for good threw
   * away, which a window can still show. One that is only gone since a restart is saved, as the person may have edited it.
   */
  accept(who: Who, items: { field: FillField; text: string; before: string; at?: number }[]) {
    const { store, mind } = this.services;
    this.drafted(who, items.map(({ field }) => field));
    store.db.transaction(() => {
      if (items.some(({ field, before }) => this.current(who, field).trim() !== before.trim())) throw new LumenError('profile_changed', 409);
      if (items.some(({ field, at }) => this.thrown(who, field, at)) || items.some(({ field, text }) => this.takes(who, field, text))) throw new LumenError('profile_changed', 409);
      const previous = this.previous(who);
      const before = Object.fromEntries(items.map(({ field }) => [field, this.current(who, field)]));
      const record = this.write(who, Object.fromEntries(items.map(({ field, text }) => [field, text])));
      for (const { field } of items) previous[field] = { before: before[field]!, filled: this.current(who, field) };
      this.keepPrevious(who, previous);
      mind.timeline.add({ kind: 'profile', recordId: record.id });
    })();
    for (const { field } of items) this.of(who).drafts.delete(field);
    mind.soon();
  }

  /** Whether a draft is older than a deletion for good and did not outlive it. `at` tells which draft the window shows. */
  private thrown(who: Who, field: FillField, at = 0) {
    const { drafts, cleared } = this.of(who);
    const draft = drafts.get(field);
    return cleared > 0 && at <= cleared && !(draft?.at === at && this.stands(draft));
  }

  /** Whether a text would remove something the model or the search did not know about. */
  private takes(who: Who, field: FillField, text: string) {
    const draft = this.of(who).drafts.get(field);
    const now = this.written(who, field);
    return Boolean(draft && now) && (Boolean(draft!.part) || draft!.before.trim() !== this.current(who, field).trim()) && !text.includes(now);
  }

  skip(who: Who, fields: FillField[]) {
    const { drafts, outcomes } = this.of(who);
    for (const field of fields) { drafts.delete(field); outcomes.delete(field); }
  }

  /** Puts back what filled fields said before, for as long as nobody changed them since. */
  undo(who: Who, fields: FillField[]) {
    const { store, mind } = this.services;
    store.db.transaction(() => {
      const previous = this.previous(who);
      if (fields.some((field) => !previous[field])) throw new LumenError('profile_changed', 409);
      const older = Object.fromEntries(fields.map((field) => [field, previous[field]!.before || (field === 'name' ? 'Me' : null)]));
      checkReturn(older, Object.fromEntries(fields.map((field) => [field, this.current(who, field)])));
      const record = asWritten(() => this.write(who, older));
      for (const field of fields) delete previous[field];
      this.keepPrevious(who, previous);
      mind.timeline.add({ kind: 'profile', recordId: record.id });
    })();
    mind.soon();
  }

  /** Saves what the person typed about an organization, or makes a new one. */
  saveOrganization(id: string | null, data: RecordData): Organization {
    const { mind } = this.services;
    const record = id === null ? this.organizations.create(data as RecordData & { name: string }) : this.organizations.save(id, data);
    mind.timeline.add({ kind: 'profile', recordId: record.id });
    mind.soon();
    return this.organizations.find(record.id);
  }

  listOrganizations() {
    this.tidy();
    return this.organizations.state();
  }
  choose(input: { primary?: string | null; project?: ProjectChoice }) { this.organizations.choose(input); return this.organizations.state(); }
  connectedTo(id: string): ConnectedList {
    this.organizations.find(id);
    const items = connected(this.services.store, [id], this.now());
    return { me: null, total: items.length, items: items.slice(0, SHOWN) };
  }

  private answered() { return JSON.parse(this.services.store.getSetting(ANSWERED) ?? '[]') as { name: string; answer: Answer }[]; }

  /** Names the person may belong to, without those they answered for. Nothing is saved and no model is asked. */
  find(): Found {
    const { me, names } = this.person();
    const answered = this.answered();
    return {
      answered: answered.flatMap(({ name, answer }) => answer === 'no' ? [{ name, answer }] : []),
      candidates: find({ store: this.services.store, options: this.options(), me, names, organizations: this.organizations.list(), 
        answered: answered.filter(({ answer }) => answer === 'no').map(({ name }) => name), partners: answered.filter(({ answer }) => answer === 'partner').map(({ name }) => name) }),
    };
  }

  /** What could be linked to an organization. A link without words that the person once took away is not offered again. */
  unlinkedTo(id: string): Unlinked {
    const { store, relationships } = this.services;
    const { me, called } = this.person();
    const found = unlinked({ store, options: this.options(), me, called, current: '', organization: this.about(id) }).filter((record) => !relationships.wasRemoved(record, id, ''));
    return { total: found.length, items: found.slice(0, AT_ONCE).flatMap((record) => store.links.describe(record) ?? []) };
  }

  /** Links these records to the organization, as far as they are still offered, and says which links that made. */
  linkTo(id: string, records: readonly string[]): { made: MadeLink[] } {
    const { store, relationships, mind } = this.services;
    const made = store.db.transaction(() => {
      const offered = new Set(this.unlinkedTo(id).items.map((item) => item.id));
      return [...new Set(records)].filter((record) => offered.has(record)).map((sourceId): MadeLink => {
        const { relationship } = relationships.create({ sourceId, targetId: id, origin: 'suggestion', originRef: 'app' });
        return { id: relationship.id, revision: relationship.updatedAt };
      });
    }).immediate();
    if (!made.length) throw new LumenError('organization_links', 409);
    mind.soon();
    return { made };
  }

  /** Takes back links that `linkTo` made: all of them, or none when somebody changed one since. */
  unlinkFrom(id: string, made: readonly MadeLink[]) {
    const { store, relationships, mind } = this.services;
    store.db.transaction(() => {
      for (const link of made) {
        const now = relationships.find(link.id);
        if (now?.targetId !== id || now.status !== 'active' || now.updatedAt !== link.revision) throw new LumenError('organization_links', 409);
        relationships.remove(link.id, link.revision);
      }
    }).immediate();
    mind.soon();
    return { removed: made.length };
  }

  /**
   * The person's answer about a name. Only `yes` makes an organization, with what it is to them, and only `same` joins two
   * names. `no` is kept so Lumen does not ask again, `ask` forgets an answer, and `apart` takes a joined name off again.
   * Joining adds a name to one organization and touches no other record.
   */
  answer(name: string, answer: 'no' | 'yes' | 'same' | 'apart' | 'ask', { id, relationship }: { id?: string; relationship?: Relationship } = {}) {
    const { store } = this.services;
    const rest = this.answered().filter((item) => keyOf(item.name) !== keyOf(name));
    return store.db.transaction(() => {
      let to: Organization | null = null;
      if (answer === 'yes') {
        if (this.organizations.list().some(({ data }) => namesOf(data).some((item) => keyOf(item) === keyOf(name)))) throw new LumenError('organization_known', 409);
        to = this.saveOrganization(null, { name, ...(relationship && { relationship }) });
      } else if (answer === 'same') {
        const { data } = this.organizations.find(id ?? '');
        const written = String(data.other_names ?? '').trim();
        // The name is one of theirs already.
        if (namesOf(data).includes(name) || written.split('\n').includes(name)) throw new LumenError('organization_known', 409);
        to = this.saveOrganization(id!, { other_names: [written, name].filter(Boolean).join('\n') });
      } else if (answer === 'apart') {
        const { data } = this.organizations.find(id ?? '');
        const names = String(data.other_names ?? '').split('\n').filter((item) => item.trim() !== name && nameIn(item) !== name);
        to = this.saveOrganization(id!, { other_names: names.join('\n') || null });
      }
      const next = answer === 'no' ? [...rest, { name, answer }].slice(-ANSWERS_KEPT) : rest;
      store.setSetting(ANSWERED, next.length ? JSON.stringify(next) : null);
      return { organization: to, ...this.organizations.state() };
    })();
  }

  /** One answer about several names: all of them are saved, or none. */
  answerAll(names: readonly string[], answer: 'yes' | 'no', relationship?: Relationship) {
    return this.services.store.db.transaction(() => {
      for (const name of names.filter((item, at) => names.findIndex((other) => keyOf(other) === keyOf(item)) === at)) this.answer(name, answer, { ...(relationship && { relationship }) });
      return this.organizations.state();
    }).immediate();
  }

  cancel(who?: Who) { if (!who || this.run?.who === who) this.run?.stop.abort(); }
  /** Settles when the run going on now has ended. */
  async finished() { await this.run?.done; }
  close() { this.closed = true; this.cancel(); }
}
