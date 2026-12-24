import type { RelationshipStore } from '../db/relationships';
import type { Store, StoredRecord } from '../db/store';
import { LumenError } from '../errors';
import { noneErased } from '../generate/chosen-model';
import type { GenerationService } from '../generate/service';
import { stoppedByKey } from '../secrets/store-errors';
import type { Autopilot } from '../mind/autopilot';
import { SAID } from '../mind/types';
import { same } from '../models/alternative';
import type { ModelChoices } from '../models/choices';
import { savedModel } from '../models/saved';
import { UNSENT } from '../review/finder';
import { buildRequest, FORMAT, readAdvice, type SavedAdvice, versionOf } from './advice';
import type { GuidanceMemory } from './memory';
import type { FinderModel, Place } from '../review/types';
import type { Advice, AdviceState, Fact } from './types';

const BUSY_MS = 2_000;
const BUSY_TRIES = 30;

interface Services { store: Store; relationships: RelationshipStore; generation: GenerationService; mind: Autopilot; choices: ModelChoices; busyMs?: number }
interface Context { facts: Fact[]; around: string[]; finished: boolean; today: string; linkable: (id: string) => boolean }

/**
 * Asks the model the person chose about one record. It runs when they press the button, or when a
 * record is opened while background AI is on and today's limit is not used up. Every reply is checked
 * before it is kept, and what it says is only ever shown: the person's answer is what changes anything.
 */
export class Advisor {
  private readonly stop = new AbortController();
  /** The record being read now. One at a time, so opening many records does not start many requests. */
  private working: { id: string; auto: boolean; model: FinderModel; done: Promise<void> } | null = null;
  /** Why the last request about a record failed, for the text it was about. */
  private readonly problems = new Map<string, { version: string; code: string; model: FinderModel }>();

  constructor(private readonly services: Services, private readonly memory: GuidanceMemory) {}

  get busy() { return this.working !== null; }

  /** What is known without asking. Null when the record is finished, or has a title and nothing else to go by. */
  state(record: StoredRecord, context: Context): AdviceState | null {
    if (context.finished || SAID.includes(record.collectionId)) return null;
    const { store, mind, generation } = this.services;
    const said = Object.values(record.data).filter((value) => value !== null && value !== '' && value !== false).length;
    if (!context.around.length && said < 2) return null;
    const { advice, answers } = this.memory.read(record.id);
    const version = versionOf(record.data);
    const problem = this.problems.get(record.id);
    const error = problem?.version === version ? problem.code : null;
    const current = advice?.version === version;
    const { settings, ai } = mind.status();
    const model = savedModel(store, generation, 'suggest');
    const answered = new Set(answers.map(({ key }) => key));
    const live = (id: string) => store.links.describe(id);
    const show = (item: SavedAdvice): Advice[] => {
      const basis = item.basis.map(live);
      const target = item.target ? live(item.target) : null;
      // A record that was deleted or linked since takes what rests on it along.
      if (answered.has(item.key) || basis.some((found) => !found) || (item.target && (!target || !context.linkable(item.target)))) return [];
      return [{ ...item, kind: item.kind as Advice['kind'], basis: basis.flatMap((found) => found ?? []), target: target ?? undefined }];
    };
    const working = this.working?.id === record.id ? this.working : null;
    // The cost limit stops cloud models only, so one on this computer goes on within the number of requests.
    const free = ai.state === 'waiting' && ai.costReached && ai.usedToday < ai.limit && model?.place === 'device';
    return {
      model, error, working: Boolean(working), asked: working?.model ?? (error ? problem!.model : null),
      // `needs_key` is about the model for questions. Suggestions can have another one, so its own key counts.
      auto: Boolean(model && this.alone(model) && mind.mayRead(model) && !generation.waitsForKey(model.provider) && !generation.closed(model.provider)) && settings.running && (ai.state === 'ready' || ai.state === 'needs_key' || ai.state === 'web' || free) && !current && !error && !this.working,
      over: ai.usedToday >= ai.limit,
      result: advice ? { model: advice.model, provider: advice.provider, place: advice.place, at: advice.at, old: !current, items: advice.items.flatMap(show), questions: advice.questions } : null,
    };
  }

  /** Reading by itself was allowed for the model for questions. One kept for suggestions joins in only on this computer. */
  private alone(model: FinderModel) {
    const { store, generation, mind } = this.services;
    return model.place === 'device' || (same(model, savedModel(store, generation, 'ask')) && mind.mayRead(model));
  }

  /**
   * Starts one request and answers at once. The caller names the model it showed, so records never go to one the
   * person did not see. `picked` is a checked model for this request only. Without it the saved one is asked.
   */
  start(record: StoredRecord, context: Context, shown: { provider: string; model: string; place?: Place; locale: 'en' | 'vi'; auto?: boolean }, picked: FinderModel | null = null) {
    const state = this.state(record, context);
    if (!state || (shown.auto && !state.auto)) return;
    if (this.working) {
      if (this.working.id === record.id) return;
      throw new LumenError('generation_busy', 409);
    }
    const model = picked ?? state.model;
    if (!model) throw new LumenError('suggest_no_model', 409);
    if (model.provider !== shown.provider || model.model !== shown.model || (shown.place && model.place !== shown.place)) throw new LumenError('suggest_model_changed', 409);
    const { store, generation, mind, choices } = this.services;
    const watched = choices.watch(model, picked ? null : 'suggest');
    /** What the person asks for counts too, but only what starts by itself is held against the cost limit. */
    const count = mind.counting(model, { cost: Boolean(shown.auto) });
    const still = () => {
      watched();
      // The model for questions can become another one while this waits for its key.
      if (shown.auto && !this.alone(model)) throw new LumenError('suggest_model_changed', 409);
      if (shown.auto && (!mind.settings().ai || !mind.mayRead(model) || (!count.sent && (mind.spentAll() || mind.overCost(model))))) throw new LumenError('generation_busy', 409);
    };
    const version = versionOf(record.data);
    const { answers, advice } = this.memory.read(record.id);
    const kept = (advice?.items ?? []).filter((item) => answers.some(({ key }) => key === item.key)).map(({ text }) => text);
    const unerased = noneErased(store);
    const request = buildRequest({ ...context, store, record, locale: shown.locale, answered: [...new Set([...answers.flatMap(({ text }) => text ?? []), ...kept])] });
    // Reading by itself ends when the person turns background AI off or pauses it. What they asked for goes on.
    const signal = shown.auto ? AbortSignal.any([this.stop.signal, mind.whileAllowed]) : this.stop.signal;
    const { erasures } = store;
    const ask = async () => {
      this.problems.delete(record.id);
      try {
        const { text } = await this.send(() => {
          still();
          return generation.workspaceText({
            provider: model.provider, model: model.model, operation: 'process', background: true, asks: !shown.auto, system: request.system, prompt: request.prompt, format: FORMAT, effort: 'low', still, kept: unerased, ...count.counted,
          }, signal);
        }, Boolean(shown.auto));
        signal.throwIfAborted();
        // The reply may repeat a record that was deleted for good meanwhile. The request still counts.
        if (erasures !== store.erasures) return count.failed();
        const reply = readAdvice(text, request, context.linkable);
        if (!reply) throw new LumenError('mind_reply', 502);
        if (!store.links.describe(record.id)) return;
        store.db.transaction(() => {
          this.memory.advise(record.id, { ...reply, version, model: model.model, provider: model.provider, place: model.place, at: Date.now() });
          mind.timeline.add({ kind: 'advised', recordId: record.id, detail: model.model });
          count.told();
        })();
      } catch (error) {
        if (signal.aborted) {
          // Stopped by the person, so it is no problem to show. One that left for a service stays counted. While Lumen closes nothing is written any more.
          if (!this.stop.signal.aborted) count.unsent();
          return;
        }
        const code = error instanceof LumenError ? error.code : 'generation_failed';
        // The cost limit was reached while it waited. The page says that by itself, and it may ask again tomorrow.
        if (shown.auto && code === 'generation_busy' && (mind.spentAll() || mind.overCost(model))) {
          count.unsent();
          return;
        }
        this.problems.set(record.id, { version, code, model });
        // Nothing was sent when the model was busy or changed, its saved key could not be used, or a record is gone.
        if (UNSENT.has(code) || stoppedByKey(code)) count.unsent();
        else count.failed();
      } finally {
        this.working = null;
      }
    };
    this.working = { id: record.id, auto: Boolean(shown.auto), model, done: Bun.sleep(0).then(ask) };
  }

  /** Gives way to a question the person is asking, and tries again when it was them who asked for this. */
  private async send<T>(work: () => Promise<T>, once: boolean) {
    for (let attempt = 1; ; attempt += 1) {
      try { return await work(); } catch (error) {
        if (once || attempt >= BUSY_TRIES || !(error instanceof LumenError) || error.code !== 'generation_busy') throw error;
        await Bun.sleep(this.services.busyMs ?? BUSY_MS);
        this.stop.signal.throwIfAborted();
      }
    }
  }

  /** Settles when the request going on now has ended. */
  async finished() { await this.working?.done; }
  close() { this.stop.abort(); }
}
