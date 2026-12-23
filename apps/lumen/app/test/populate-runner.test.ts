import { describe, expect, test } from 'bun:test';
import { ApiError } from '../src/ui/api';
import { generateBatch, saveReviewed } from '../src/ui/lib/populate/api';
import { DuplicateIndex, summarizeRun } from '../src/ui/lib/populate/analysis';
import { DEFAULT_SETTINGS, normalizeSettings, planBatches, type PopulateSettings } from '../src/ui/lib/populate/plan';
import { populateRunning, startPopulateRun, type BatchOutput, type RunnerDeps, type RunState } from '../src/ui/lib/populate/runner';
import type { Field, RecordData } from '../src/ui/types';

const fields: Field[] = [
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'stage', label: 'Stage', type: 'choice', options: ['Lead', 'Won', 'Lost'] },
];

const error = (code: string) => Object.assign(new Error(code), { code });

type Reply = BatchOutput | Error | ((signal: AbortSignal, onRecord: (data: RecordData) => void) => Promise<BatchOutput>);

function harness(replies: Reply[], options: { existing?: string[]; save?: boolean } = {}) {
  const calls: { instruction: string; collectionId: string }[] = [];
  const saved: RecordData[][] = [];
  const updates: RunState[] = [];
  let next = 0;
  const deps: RunnerDeps = {
    fields: () => fields,
    existingTitles: async () => options.existing ?? [],
    generate: async ({ batch, instruction }, signal, onRecord) => {
      // Replies start on a later tick, as a real request does, so the handle exists by then.
      await Promise.resolve();
      calls.push({ instruction, collectionId: batch.collectionId });
      const reply = replies[next++];
      if (!reply) throw error('generation_empty');
      if (reply instanceof Error) throw reply;
      if (typeof reply === 'function') return reply(signal, onRecord);
      for (const item of reply.items) onRecord(item);
      return reply;
    },
    save: options.save ? async (_, items) => { saved.push(items); return items.map((_, index) => `id-${saved.length}-${index}`); } : undefined,
    wait: async (_, signal) => { if (signal.aborted) throw error('cancelled'); },
    now: () => 1_000 + next * 500,
    onUpdate: (state) => updates.push(state),
  };
  return { deps, calls, saved, updates };
}

const ok = (titles: string[], costUsd: number | null = 0.01): BatchOutput => ({
  items: titles.map((title) => ({ title, stage: 'Lead' })),
  skipped: 0,
  usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30, costUsd },
});

const run = (part: Partial<PopulateSettings>, replies: Reply[], options: Parameters<typeof harness>[1] = {}) => {
  const settings = normalizeSettings({ ...DEFAULT_SETTINGS, ...part });
  const h = harness(replies, options);
  const handle = startPopulateRun({ batches: planBatches(settings, ['a'], 'en', 5), settings, syntheticTitles: ['Earlier sample'], deps: h.deps });
  return { ...h, handle };
};

describe('populate runner', () => {
  test('runs every batch, drops duplicates and reports a summary', async () => {
    const { handle, calls } = run({ batches: 2, batchSize: 3 }, [
      ok(['Alpha clinic intake', 'Existing record', 'Beta freight quote']),
      ok(['alpha CLINIC intake!', 'Gamma school roster', 'Delta energy audit']),
    ], { existing: ['Existing record'] });
    const final = await handle.done;
    expect(final.reason).toBe('complete');
    expect(final.counts).toMatchObject({ received: 6, kept: 4, duplicateExisting: 1, duplicateRun: 1, completedBatches: 2 });
    expect(final.kept.map((item) => item.title)).toEqual(['Alpha clinic intake', 'Beta freight quote', 'Gamma school roster', 'Delta energy audit']);
    expect(final.costUsd).toBeCloseTo(0.02);
    expect(final.summary?.byIndustry.reduce((sum, row) => sum + row.kept, 0)).toBe(4);
    // The second batch is asked to avoid what the first made and earlier synthetic titles, never the user's records.
    expect(calls[1]!.instruction).toContain('Alpha clinic intake');
    expect(calls[0]!.instruction).toContain('Earlier sample');
    expect(calls.some((call) => call.instruction.includes('Existing record'))).toBe(false);
    expect(populateRunning()).toBe(false);
  });

  test('only one run at a time', async () => {
    const first = run({ batches: 1 }, [ok(['One'])]);
    expect(() => run({ batches: 1 }, [ok(['Two'])])).toThrow('generation_busy');
    await first.handle.done;
  });

  test('saves each batch as it goes in auto mode', async () => {
    const { handle, saved } = run({ batches: 2, saveMode: 'auto' }, [ok(['First one here']), ok(['Second one here'])], { save: true });
    const final = await handle.done;
    expect(saved).toHaveLength(2);
    expect(final.kept.map((item) => item.id)).toEqual(['id-1-0', 'id-2-0']);
  });

  test('review mode never invokes an available automatic save callback', async () => {
    const { handle, saved } = run({ batches: 1, saveMode: 'review' }, [ok(['Review first'])], { save: true });
    expect((await handle.done).kept).toHaveLength(1);
    expect(saved).toEqual([]);
  });

  test('cancelling during duplicate lookup drops the batch before processing or saving it', async () => {
    const { deps, calls, saved } = harness([ok(['Late title']), ok(['Never requested'])], { save: true });
    const lookup = Promise.withResolvers<string[]>();
    const started = Promise.withResolvers<void>();
    deps.existingTitles = () => {
      started.resolve();
      return lookup.promise;
    };
    const settings = normalizeSettings({ batches: 2, saveMode: 'auto' });
    const handle = startPopulateRun({ settings, batches: planBatches(settings, ['a'], 'en', 5), deps });
    await started.promise;
    handle.cancel();
    lookup.resolve([]);
    const final = await handle.done;
    expect(final.reason).toBe('cancelled');
    expect(final.batches.map((batch) => batch.status)).toEqual(['cancelled', 'skipped']);
    expect(final.counts).toMatchObject({ received: 0, kept: 0, failedBatches: 0 });
    expect(final.kept).toEqual([]);
    expect(saved).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  test('a cancellation while matching a title is checked again immediately before saving', async () => {
    let cancel = () => {};
    const record = { get title() { cancel(); return 'Cancelled'; } };
    const { handle, saved } = run({ batches: 1, saveMode: 'auto' }, [{ items: [record], skipped: 0 }], { save: true });
    cancel = handle.cancel;
    const final = await handle.done;
    expect(final.reason).toBe('cancelled');
    expect(final.batches[0]!.status).toBe('cancelled');
    expect(final.kept).toEqual([]);
    expect(saved).toEqual([]);
  });

  test('closing a review preserves the first save receipt and prevents later dataset saves', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const records = ['first', 'second'].map((collectionId) => ({ collectionId, data: { title: 'Example' } }));
    const result = await saveReviewed(records, [true, true], 'fixture', controller.signal, async (id) => {
      calls.push(id);
      controller.abort();
      return ['saved'];
    });
    expect(calls).toEqual(['first']);
    expect(result.saved).toEqual([{ index: 0, id: 'saved' }]);
  });

  test('cancelling drops the running batch, sends nothing more and never retries it', async () => {
    let release: () => void = () => {};
    const { handle, calls, saved } = run({ batches: 3, saveMode: 'auto' }, [
      ok(['Kept before cancel']),
      (signal) => new Promise<BatchOutput>((_, reject) => {
        release = () => reject(error('cancelled'));
        signal.addEventListener('abort', () => release());
      }),
      ok(['Never asked for']),
    ], { save: true });
    while (calls.length < 2) await Bun.sleep(1);
    handle.cancel();
    const final = await handle.done;
    expect(final.reason).toBe('cancelled');
    expect(calls).toHaveLength(2);
    expect(saved).toHaveLength(1);
    expect(final.batches.map((item) => item.status)).toEqual(['done', 'cancelled', 'skipped']);
  });

  test('a reply that lands as the user cancels is not kept', async () => {
    let cancel = () => {};
    const { handle, saved } = run({ batches: 2, saveMode: 'auto' }, [
      async () => { cancel(); return ok(['Late reply']); },
    ], { save: true });
    cancel = handle.cancel;
    const final = await handle.done;
    expect(final.reason).toBe('cancelled');
    expect(final.kept).toEqual([]);
    expect(saved).toEqual([]);
  });

  test('stop finishes the running batch, then ends', async () => {
    let stop = () => {};
    const { handle, calls } = run({ batches: 3 }, [async () => { stop(); return ok(['Finished batch']); }, ok(['Not run'])]);
    stop = handle.stop;
    const final = await handle.done;
    expect(final.reason).toBe('stopped');
    expect(final.kept).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  test('the spend cap ends the run before a batch that would pass it', async () => {
    const { handle, calls } = run({ batches: 5, maxCostUsd: 0.05 }, [ok(['A first'], 0.02), ok(['B second'], 0.02), ok(['C third'], 0.02)]);
    const final = await handle.done;
    expect(final.reason).toBe('budget');
    expect(calls).toHaveLength(2);
    expect(final.costUsd).toBeLessThanOrEqual(0.05);
  });

  test('a cap cannot be kept with an unpriced model, so the run stops', async () => {
    const { handle, calls } = run({ batches: 3, maxCostUsd: 1 }, [ok(['Unpriced'], null), ok(['More'])]);
    expect((await handle.done).reason).toBe('unpriced');
    expect(calls).toHaveLength(1);
  });

  test('a capped run stops on the first failed or empty request with unknown cost', async () => {
    for (const code of ['generation_empty', 'generation_failed', 'provider_timeout', 'provider_error', 'internal_error', 'offline']) {
      const { handle, calls } = run({ batches: 3, maxCostUsd: 1 }, [ok(['Priced']), error(code), ok(['Never'])]);
      const final = await handle.done;
      expect(calls).toHaveLength(2);
      expect(final).toMatchObject({ reason: 'unpriced', error: code, unpriced: true, costUsd: 0.01 });
      expect(final.summary).toMatchObject({ unpriced: true, costUsd: 0.01 });
      expect(final.batches.map((item) => item.status)).toEqual(['done', 'failed', 'skipped']);
    }
  });

  test('a run that stops because its key or model could not be used cost nothing for that request', async () => {
    for (const code of ['key_denied', 'key_changed', 'keychain_unavailable', 'generate_no_model', 'suggest_model_changed']) {
      const { handle, calls } = run({ batches: 3, maxCostUsd: 1 }, [ok(['Priced']), error(code), ok(['Never'])]);
      expect(await handle.done).toMatchObject({ reason: 'fatal', error: code, unpriced: false, costUsd: 0.01 });
      expect(calls).toHaveLength(2);
    }
  });

  test('missing, invalid and partial charges cannot start another capped request', async () => {
    const replies: Reply[] = [
      { items: [], skipped: 1 },
      { items: [{ title: 'No usage' }], skipped: 0 },
      ok(['Not finite'], Number.NaN), ok(['Negative'], -1), ok(['Unbounded'], Infinity),
      async (_, onRecord) => { onRecord({ title: 'Partial' }); throw error('provider_timeout'); },
      async (_, onRecord) => { onRecord({ title: 'Already started' }); throw error('generation_busy'); },
    ];
    for (const reply of replies) {
      const { handle, calls } = run({ batches: 2, maxCostUsd: 1 }, [reply, ok(['Never'])]);
      expect(await handle.done).toMatchObject({ reason: 'unpriced', unpriced: true, costUsd: null });
      expect(calls).toHaveLength(1);
    }
    const last = run({ batches: 1, maxCostUsd: 1 }, [ok(['Final batch'], null)]);
    expect((await last.handle.done).reason).toBe('unpriced');
    const free = run({ batches: 2, maxCostUsd: 1 }, [ok(['Free'], 0), ok(['Still free'], 0)]);
    expect(await free.handle.done).toMatchObject({ reason: 'complete', unpriced: false, costUsd: 0 });
  });

  test('capped generation never retries a failed stream as a second preview request', async () => {
    const requests: string[] = [];
    const settings = normalizeSettings({ batches: 2, maxCostUsd: 1 });
    const { deps } = harness([]);
    deps.generate = (input, signal, onRecord) => generateBatch({ provider: 'fixture' }, input, signal, onRecord, {
      stream: async () => { requests.push('stream'); throw new ApiError('provider_non_streaming'); },
      request: async () => { requests.push('fallback'); throw new ApiError('generation_empty'); },
    });
    const final = await startPopulateRun({ settings, batches: planBatches(settings, ['a'], 'en', 5), deps }).done;
    expect(final).toMatchObject({ reason: 'unpriced', error: 'provider_non_streaming' });
    expect(requests).toEqual(['stream']);
  });

  test('capped runs do not retry even when a busy or unavailable response precedes any record', async () => {
    for (const code of ['generation_busy', 'key_unavailable']) {
      const { handle, calls } = run({ batches: 2, maxCostUsd: 1 }, [error(code), ok(['Never'])]);
      expect(await handle.done).toMatchObject({ reason: 'fatal', error: code });
      expect(calls).toHaveLength(1);
    }
  });

  test('a busy generator is retried once; a key problem ends the run', async () => {
    const busy = run({ batches: 1 }, [error('generation_busy'), ok(['After retry'])]);
    expect((await busy.handle.done).counts.kept).toBe(1);
    const auth = run({ batches: 3 }, [error('provider_auth'), ok(['Never'])]);
    const final = await auth.handle.done;
    expect(final.reason).toBe('fatal');
    expect(final.error).toBe('provider_auth');
    expect(auth.calls).toHaveLength(1);
  });

  test('soft failures continue until two in a row', async () => {
    const { handle, calls } = run({ batches: 5 }, [error('provider_timeout'), ok(['Recovered']), error('generation_empty'), error('provider_error'), ok(['Unreached'])]);
    const final = await handle.done;
    expect(final.reason).toBe('failures');
    expect(calls).toHaveLength(4);
    expect(final.counts.failedBatches).toBe(3);
    expect(final.kept.map((item) => item.title)).toEqual(['Recovered']);
  });

  test('records received before a stream broke are kept as a partial batch', async () => {
    const { handle } = run({ batches: 1 }, [async (_, onRecord) => {
      onRecord({ title: 'Partial one', stage: 'Won' });
      throw error('provider_error');
    }]);
    const final = await handle.done;
    expect(final.batches[0]!.status).toBe('partial');
    expect(final.kept).toHaveLength(1);
    expect(final.unpriced).toBe(true);
  });
});

describe('duplicates and research summary', () => {
  test('exact and near-duplicate titles are found, short titles only exactly', () => {
    const index = new DuplicateIndex(['Quarterly revenue review for Acme']);
    expect(index.match('quarterly  REVENUE review for acme')).toBe('existing');
    expect(index.match('Quarterly revenue review for Acme Ltd')).toBe('existing');
    expect(index.match('Hiring plan for the design team')).toBeNull();
    index.add('Tea', 'run');
    expect(index.match('tea')).toBe('run');
    expect(index.match('Tea set')).toBeNull();
  });

  test('summary covers industries, fill and choice use', () => {
    const summary = summarizeRun({
      records: [
        { collectionId: 'a', industry: 'retail', title: 'Store opening', data: { title: 'Store opening', stage: 'Lead' } },
        { collectionId: 'a', industry: 'retail', title: 'Holiday rush', data: { title: 'Holiday rush', stage: null } },
      ],
      counts: { requested: 4, received: 3, kept: 2, invalid: 0, duplicateExisting: 1, duplicateRun: 0, failedBatches: 0, completedBatches: 2, plannedBatches: 2 },
      planned: [{ industry: 'retail', count: 2 }, { industry: 'media', count: 2 }],
      fields: { a: fields },
      costUsd: null,
      unpriced: true,
      durationMs: 3_000,
    });
    expect(summary.byIndustry).toEqual([{ industry: 'retail', planned: 2, kept: 2 }, { industry: 'media', planned: 2, kept: 0 }]);
    expect(summary.fieldFill.find((row) => row.key === 'a.stage')?.fill).toBe(0.5);
    expect(summary.choiceCoverage).toEqual([{ key: 'a.stage', label: 'Stage', used: 1, options: 3 }]);
    expect(summary.spread).toBe(1);
    expect(summary.vocabulary).toBe(1);
  });
});
