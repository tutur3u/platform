import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { keepSchema } from '../chat-changes/added-since';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { modelSetting, noneErased } from '../generate/chosen-model';
import { GENERATION_LIMITS, type GenerationService } from '../generate/service';
import { redactStoredText } from '../secrets/redact';
import { answerStays, instructions, planContext, stale, type PlanContext } from './context';
import { MAX_ATTEMPTS, type Plan } from './types';
import { draftSchema, parsePlan, validateDraft } from './validate';
import { createPlanRecords, undoPlan } from './write';

const clean = (max: number) => z.string().trim().min(1).max(max).refine((value) => redactStoredText(value) === value);
const startSchema = z.strictObject({
  previous: z.uuid().nullable(),
  turnRevision: z.int().positive(),
  provider: clean(120),
  model: clean(200),
  locale: z.enum(['en', 'vi']),
  source: z.enum(['question', 'answer']),
  scope: z.union([
    z.strictObject({ kind: z.literal('all') }),
    z.strictObject({ kind: z.enum(['records', 'collections']), ids: z.array(z.string().min(1).max(160)).min(1).max(200) }),
  ]),
});
const version = { id: z.uuid(), revision: z.number().int().positive() };
const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...version, action: z.literal('review'), draft: draftSchema }),
  z.strictObject({ ...version, action: z.literal('apply'), confirmed: z.literal(true) }),
  z.strictObject({ ...version, action: z.literal('undo'), keep: keepSchema.optional() }),
  z.strictObject({ ...version, action: z.literal('cancel') }),
]);
type Row = { state: string; fingerprint: string; updated_at: number };

function read(row: Row): Plan {
  const plan = JSON.parse(row.state) as Plan;
  // An interrupted server cannot finish its pending request. Never retry automatically.
  if (plan.status === 'planning' && Date.now() - row.updated_at > GENERATION_LIMITS.localTimeoutMs + 30_000) {
    return { ...plan, status: 'failed', error: 'provider_timeout' };
  }
  return plan;
}

function failure(error: unknown) {
  return error instanceof LumenError && /^[a-z_]{1,48}$/.test(error.code) ? error.code : 'generation_failed';
}

export class PlanService {
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly store: Store,
    private readonly relationships: RelationshipStore,
    private readonly generation: Pick<GenerationService, 'workspaceText'>
  ) {}

  private get db() {
    return this.store.db;
  }

  list(threadId: string) {
    const rows = this.db.query('SELECT state, updated_at FROM chat_plans WHERE thread_id = ?').all(threadId) as Row[];
    return rows.map(read);
  }

  private find(threadId: string, turnId: string) {
    return this.db.query('SELECT * FROM chat_plans WHERE thread_id = ? AND turn_id = ?').get(threadId, turnId) as Row | null;
  }

  private save(plan: Plan) {
    const next = { ...plan, revision: plan.revision + 1 };
    const result = this.db.query('UPDATE chat_plans SET state = ?, updated_at = ? WHERE id = ? AND turn_id = ?')
      .run(JSON.stringify(next), Date.now(), plan.id, plan.turnId);
    if (!result.changes) throw stale();
    return next;
  }

  private fresh(threadId: string, plan: Plan, expected: string): PlanContext {
    const context = planContext(this.store, threadId, plan.turnId, plan.source);
    if (context.fingerprint !== expected) throw stale();
    return context;
  }

  async generate(threadId: string, turnId: string, body: unknown, signal?: AbortSignal) {
    const request = startSchema.safeParse(body);
    if (!request.success) throw new LumenError('invalid_request');
    if (signal?.aborted) throw new LumenError('cancelled', 409);
    const { provider, model, source, previous, locale, scope } = request.data;
    const setting = modelSetting(this.store, 'ask');
    const erased = noneErased(this.store);
    // Asked again right before it is sent, as the person can leave linked records out while it waits.
    const kept = () => { erased(); if (source === 'answer') answerStays(this.store, threadId, turnId); };
    const { plan, context } = this.db.transaction(() => {
      const row = this.find(threadId, turnId);
      const current = row && read(row);
      if ((current?.id ?? null) !== previous || (current && !['failed', 'cancelled', 'clarify'].includes(current.status))) throw stale();
      const attempt = (current?.attempt ?? 0) + 1;
      if (attempt > MAX_ATTEMPTS) throw new LumenError('plan_limit', 409);
      if (source === 'answer') answerStays(this.store, threadId, turnId);
      const context = planContext(this.store, threadId, turnId, source);
      const { turn } = context;
      if (turn.createdAt !== request.data.turnRevision || JSON.stringify(turn.scope) !== JSON.stringify(scope)
        || (turn.provider && turn.provider !== provider) || (turn.model && turn.model !== model)) throw stale();
      const plan: Plan = { id: randomUUID(), turnId, revision: 1, status: 'planning', provider, model, source, attempt };
      const now = Date.now();
      this.db.query(`INSERT INTO chat_plans (id, thread_id, turn_id, fingerprint, state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(turn_id) DO UPDATE SET id = excluded.id,
        fingerprint = excluded.fingerprint, state = excluded.state, created_at = excluded.created_at, updated_at = excluded.updated_at`)
        .run(plan.id, threadId, turnId, context.fingerprint, JSON.stringify(plan), now, now);
      return { plan, context };
    }).immediate();

    const controller = new AbortController();
    const runSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    this.running.set(plan.id, controller);
    let output: Partial<Plan>;
    try {
      const result = await this.generation.workspaceText({
        provider, model, setting, kept, operation: 'process', threadId, system: instructions(locale), prompt: context.prompt,
        datasetId: context.datasets.length === 1 ? context.datasets[0]?.id : undefined,
      }, runSignal);
      plan.usage = result.usage;
      runSignal.throwIfAborted();
      const checked = parsePlan(result.text, this.fresh(threadId, plan, context.fingerprint));
      if ('question' in checked) output = { status: 'clarify', question: checked.question };
      else {
        const refs = new Set(checked.draft.links.flatMap(({ from, to }) => [from, to]));
        const existing = context.existing.filter((item) => refs.has(item.ref))
          .map(({ ref, title, collectionId }) => ({ ref, title, collectionId }));
        output = { status: 'review', draft: checked.draft, existing };
      }
    } catch (error) {
      const code = failure(error);
      output = runSignal.aborted ? { status: 'cancelled' }
        : code === 'plan_ambiguous' ? { status: 'clarify' } : { status: 'failed', error: code };
    } finally {
      this.running.delete(plan.id);
    }
    return this.db.transaction(() => {
      const row = this.find(threadId, turnId);
      const current = row && read(row);
      if (!current || current.id !== plan.id) throw stale();
      if (current.status !== 'planning') return current;
      return this.save({ ...plan, ...output });
    }).immediate();
  }

  act(threadId: string, turnId: string, body: unknown, signal?: AbortSignal) {
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) throw new LumenError('invalid_request');
    const input = parsed.data;
    return this.db.transaction(() => {
      if (signal?.aborted) throw new LumenError('cancelled', 409);
      const row = this.find(threadId, turnId);
      if (!row) throw stale();
      const plan = read(row);
      if (plan.id !== input.id || plan.revision !== input.revision) throw stale();
      if (input.action === 'cancel') {
        if (!['planning', 'review', 'ready'].includes(plan.status)) throw stale();
        this.running.get(plan.id)?.abort();
        return this.save({ ...plan, status: 'cancelled', draft: undefined, existing: undefined });
      }
      if (input.action === 'undo') {
        if (plan.status !== 'applied') throw stale();
        const result = undoPlan(this.store, this.relationships, plan, input.keep);
        return this.save({ ...plan, status: 'undone', result });
      }
      if (!plan.draft || (plan.status !== 'review' && plan.status !== 'ready')) throw stale();
      const context = this.fresh(threadId, plan, row.fingerprint);
      if (input.action === 'review') {
        const draft = validateDraft(context, input.draft, plan.draft);
        return this.save({ ...plan, status: 'ready', draft });
      }
      if (plan.status !== 'ready') throw stale();
      const draft = validateDraft(context, plan.draft);
      const result = createPlanRecords(this.store, this.relationships, plan, draft, context);
      return this.save({ ...plan, status: 'applied', result });
    }).immediate();
  }
}
