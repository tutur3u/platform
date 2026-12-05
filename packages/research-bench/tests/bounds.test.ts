import { describe, expect, test } from 'vitest';
import { resolveBenchLimits, runBench, type BenchConfig } from '../src';
import {
  descriptor,
  fencedPipeline,
  fixture,
  gpuHost,
  MemoryClock,
  perfectResponder,
  policyFor,
  ScriptedRouter,
} from './helpers';

const qwen: BenchConfig = {
  id: 'qwen',
  extract: { modelId: 'qwen3-32b', hostId: gpuHost.id },
  promptVersion: 'lumen-extract-v1',
};
const policy = policyFor([{ modelId: 'qwen3-32b', host: gpuHost }]);

async function bench(
  options: {
    failFirst?: number;
    limits?: Parameters<typeof runBench>[0]['limits'];
    closeAfter?: number;
    open?: boolean;
    configs?: BenchConfig[];
  } = {}
) {
  const { view, documents } = await fixture('dev');
  const { pipeline } = await fencedPipeline(
    policy,
    options.open === false ? 0 : 1
  );
  let calls = 0;
  const router = new ScriptedRouter(
    [descriptor('qwen3-32b', gpuHost)],
    perfectResponder(view),
    options.failFirst ?? 0,
    async () => {
      calls++;
      if (options.closeAfter !== undefined && calls === options.closeAfter) {
        const fence = await pipeline.getFence('p1');
        await pipeline.setFence('p1', fence?.epoch ?? 0, 0);
      }
    }
  );
  const report = await runBench({
    projectId: 'p1',
    policy,
    router,
    pipeline,
    clock: new MemoryClock(),
    split: 'dev',
    truth: view,
    documents,
    configs: options.configs ?? [qwen],
    limits: options.limits,
  });
  return { report, router, documents };
}

describe('operation counts', () => {
  test('one extraction call per readable document, and nothing else billable', async () => {
    const { report, router, documents } = await bench();
    const result = report.results[0]!;
    expect(router.calls).toBe(documents.length);
    expect(result.operations).toMatchObject({
      modelExtractCalls: documents.length,
      artifactReads: documents.length,
      artifactWrites: documents.length,
      resultWrites: documents.length,
    });
  });

  test('a transient failure retries once per document and no more', async () => {
    const { report, router, documents } = await bench({ failFirst: 1 });
    expect(router.calls).toBe(documents.length + 1);
    expect(report.results[0]?.documents[0]?.attempts).toBe(2);
    expect(report.results[0]?.status).toBe('completed');
  });

  test('a model that always fails stops at the attempt cap for each document', async () => {
    const { report, router, documents } = await bench({ failFirst: 10_000 });
    expect(router.calls).toBe(documents.length * 2);
    expect(
      report.results[0]?.documents.every((doc) => doc.outcome === 'failed')
    ).toBe(true);
    expect(report.results[0]?.metrics.factRecall).toBe(0);
  });

  test('the run budget caps calls across every configuration', async () => {
    const { report, router } = await bench({
      limits: { maxModelCalls: 3 },
      configs: [qwen, { ...qwen, id: 'qwen-again' }],
    });
    expect(router.calls).toBe(3);
    expect(report.results.map((result) => result.status)).toEqual([
      'stopped',
      'stopped',
    ]);
    expect(report.results[0]?.stopReason).toBe('run-budget');
    expect(
      report.results[1]?.documents.every((doc) => doc.outcome === 'not-run')
    ).toBe(true);
    expect(
      report.results[0]?.documents.filter((doc) => doc.outcome === 'scored')
    ).toHaveLength(3);
  });

  test('the document budget limits how many documents are scored', async () => {
    const { report, router } = await bench({ limits: { maxDocuments: 2 } });
    expect(router.calls).toBe(2);
    expect(report.results[0]?.documents).toHaveLength(2);
  });

  test('per-document caps skip oversized documents before any call', async () => {
    const { report, router } = await bench({
      limits: { maxTextUnitsPerDocument: 50 },
    });
    const outcomes =
      report.results[0]?.documents.map((doc) => doc.outcome) ?? [];
    expect(
      outcomes.filter((outcome) => outcome === 'over-limit').length
    ).toBeGreaterThan(0);
    expect(router.calls).toBe(
      outcomes.filter((outcome) => outcome === 'scored').length
    );
  });

  test('limits cannot be raised past their ceilings', () => {
    expect(() => resolveBenchLimits({ maxModelCalls: 1_000_000 })).toThrow(
      RangeError
    );
    expect(() => resolveBenchLimits({ attemptsPerDocument: 0 })).toThrow(
      RangeError
    );
    expect(() => resolveBenchLimits({ maxPagesPerDocument: 25 })).toThrow(
      RangeError
    );
  });
});

describe('stop fence', () => {
  test('closing the fence mid-run stops further model calls', async () => {
    const { report, router } = await bench({ closeAfter: 2 });
    expect(router.calls).toBe(2);
    expect(report.results[0]?.status).toBe('stopped');
    expect(report.results[0]?.stopReason).toBe('fence-closed');
  });

  test('a fence reopened at a new epoch still stops the run that opened earlier', async () => {
    const { view, documents } = await fixture('dev');
    const { pipeline } = await fencedPipeline(policy);
    const router = new ScriptedRouter(
      [descriptor('qwen3-32b', gpuHost)],
      perfectResponder(view),
      0,
      async () => {
        if (router.calls !== 2) return;
        const closed = await pipeline.setFence('p1', 1, 0);
        await pipeline.setFence('p1', closed?.epoch ?? 0, 1);
      }
    );
    const report = await runBench({
      projectId: 'p1',
      policy,
      router,
      pipeline,
      clock: new MemoryClock(),
      split: 'dev',
      truth: view,
      documents,
      configs: [qwen],
    });
    expect((await pipeline.getFence('p1'))?.enabled).toBe(true);
    expect(router.calls).toBe(2);
    expect(report.results[0]?.stopReason).toBe('fence-closed');
  });

  test('a model removed from the allowlist mid-run gets no further calls', async () => {
    const { view, documents } = await fixture('dev');
    const live = policyFor([{ modelId: 'qwen3-32b', host: gpuHost }]);
    const { pipeline } = await fencedPipeline(live);
    const router = new ScriptedRouter(
      [descriptor('qwen3-32b', gpuHost)],
      perfectResponder(view),
      0,
      async () => {
        Object.assign(live, { allowedModels: [] });
      }
    );
    await expect(
      runBench({
        projectId: 'p1',
        policy: live,
        router: {
          // The router itself trusts its caller here, so only the bench's admission can refuse.
          extract: (call, pages) => router.extract({ ...call, policy }, pages),
          embed: router.embed,
        },
        pipeline,
        clock: new MemoryClock(),
        split: 'dev',
        truth: view,
        documents,
        configs: [qwen],
      })
    ).rejects.toThrow(/not on this project's allowlist/);
    expect(router.calls).toBe(1);
  });

  test('a fence that is closed at the start makes no calls at all', async () => {
    const { report, router } = await bench({ open: false });
    expect(router.calls).toBe(0);
    expect(report.results[0]?.stopReason).toBe('fence-closed');
    expect(
      report.results[0]?.documents.every((doc) => doc.outcome === 'not-run')
    ).toBe(true);
  });
});
