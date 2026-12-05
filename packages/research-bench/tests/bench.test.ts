import { HeldOutAccessError } from '@tuturuuu/research-generator';
import { describe, expect, test } from 'vitest';
import {
  BenchModelNotAllowed,
  benchTruth,
  compareModels,
  runBench,
  summarizeQuality,
  type BenchConfig,
} from '../src';
import {
  descriptor,
  fencedPipeline,
  fixture,
  gpuHost,
  MemoryClock,
  otherGpuHost,
  perfectResponder,
  policyFor,
  ScriptedRouter,
} from './helpers';

const qwen: BenchConfig = {
  id: 'qwen',
  extract: { modelId: 'qwen3-32b', hostId: gpuHost.id },
  promptVersion: 'lumen-extract-v1',
};

async function setup(split: 'dev' | 'held-out' = 'dev') {
  const data = await fixture(split);
  const policy = policyFor([{ modelId: 'qwen3-32b', host: gpuHost }]);
  const { pipeline, store } = await fencedPipeline(policy);
  const router = new ScriptedRouter(
    [descriptor('qwen3-32b', gpuHost)],
    perfectResponder(data.view)
  );
  return { ...data, policy, pipeline, store, router };
}

describe('scores', () => {
  test('a perfect model over a perfect reader is right on every fact', async () => {
    const { view, documents, policy, pipeline, router } = await setup();
    const clock = new MemoryClock(0);
    const report = await runBench({
      projectId: 'p1',
      policy,
      router: {
        extract: async (call, pages) => {
          clock.time += 1_000;
          return router.extract(call, pages);
        },
        embed: router.embed,
      },
      pipeline,
      clock,
      split: 'dev',
      truth: view,
      documents,
      configs: [qwen],
    });
    const [result] = report.results;
    expect(result?.status).toBe('completed');
    expect(result?.metrics.factAccuracy).toBe(1);
    expect(result?.metrics.factRecall).toBe(1);
    expect(result?.metrics.entityF1).toBe(1);
    expect(result?.metrics.linkF1).toBe(1);
    // A table row does not repeat the transfer date or purpose, so a claim that states them is not fully grounded there.
    expect(result?.metrics.groundedness).toBeGreaterThan(0.75);
    expect(result?.metrics.groundedness).toBeLessThan(1);
    expect(result?.metrics.throughputPerHour).toBe(3_600);
    expect(result?.metrics.score).toBeGreaterThanOrEqual(95);
    expect(router.calls).toBe(documents.length);
    expect(result?.operations.modelExtractCalls).toBe(documents.length);
    expect(result?.operations.resultWrites).toBe(documents.length);
    expect(result?.cost.usd).not.toBeNull();
  });

  test('wrong amounts are wrong facts, attributed to the amount field', async () => {
    const { view, documents, policy, pipeline } = await setup();
    const perfect = perfectResponder(view);
    const router = new ScriptedRouter(
      [descriptor('qwen3-32b', gpuHost)],
      (pages, call) =>
        perfect(pages, call).map((candidate) => ({
          ...candidate,
          claim: candidate.claim.replace(/paid \d+/, 'paid 1'),
        }))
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
    const facts =
      report.results[0]?.documents.flatMap((doc) => doc.facts) ?? [];
    const transfers = facts.filter((fact) => fact.factKind === 'transfer');
    expect(transfers.length).toBeGreaterThan(0);
    expect(transfers.every((fact) => fact.outcome === 'wrong')).toBe(true);
    expect(transfers.every((fact) => fact.field === 'amount')).toBe(true);
    expect(report.results[0]?.metrics.factAccuracy).toBeLessThan(1);
  });
});

describe('allowlist and host pin', () => {
  test('a model the project does not allow is refused before any call', async () => {
    const { view, documents, policy, pipeline, router } = await setup();
    await expect(
      runBench({
        projectId: 'p1',
        policy,
        router,
        pipeline,
        clock: new MemoryClock(),
        split: 'dev',
        truth: view,
        documents,
        configs: [
          {
            ...qwen,
            id: 'other',
            extract: { modelId: 'llama-4', hostId: gpuHost.id },
          },
        ],
      })
    ).rejects.toBeInstanceOf(BenchModelNotAllowed);
    expect(router.calls).toBe(0);
  });

  test('an allowed model on a host it is not pinned to is refused', async () => {
    const { view, documents, policy, pipeline, router } = await setup();
    await expect(
      runBench({
        projectId: 'p1',
        policy,
        router,
        pipeline,
        clock: new MemoryClock(),
        split: 'dev',
        truth: view,
        documents,
        configs: [
          { ...qwen, extract: { ...qwen.extract, hostId: otherGpuHost.id } },
        ],
      })
    ).rejects.toBeInstanceOf(BenchModelNotAllowed);
    expect(router.calls).toBe(0);
  });

  test('the comparison lists allowed models only, grouped by their real host', async () => {
    const { view, documents } = await setup();
    const policy = policyFor([
      { modelId: 'qwen3-32b', host: gpuHost },
      { modelId: 'gemma-3-27b', host: otherGpuHost },
    ]);
    const { pipeline } = await fencedPipeline(policy);
    const router = new ScriptedRouter(
      [
        descriptor('qwen3-32b', gpuHost),
        descriptor('gemma-3-27b', otherGpuHost),
      ],
      perfectResponder(view)
    );
    const gemma: BenchConfig = {
      id: 'gemma',
      extract: { modelId: 'gemma-3-27b', hostId: otherGpuHost.id },
      promptVersion: 'lumen-extract-v1',
    };
    const report = await runBench({
      projectId: 'p1',
      policy,
      router,
      pipeline,
      clock: new MemoryClock(),
      split: 'dev',
      truth: view,
      documents,
      configs: [qwen, gemma],
    });
    const groups = compareModels(report, policy, qwen.extract);
    expect(groups.map((group) => group.host.displayName)).toEqual([
      'Our GPU node lab-gpu-1',
      'Our GPU node lab-gpu-2',
    ]);
    expect(groups[0]?.rows[0]).toMatchObject({
      modelId: 'qwen3-32b',
      inUse: true,
      right: 100,
    });
    // Gemma leaves the allowlist: its earlier result is no longer shown.
    const narrowed = policyFor([{ modelId: 'qwen3-32b', host: gpuHost }]);
    expect(compareModels(report, narrowed).flatMap((g) => g.rows)).toHaveLength(
      1
    );
    expect(summarizeQuality(report, 'qwen')).toMatchObject({
      right: 100,
      split: 'dev',
    });
  });
});

describe('held-out is evaluation-only', () => {
  test('dev truth never contains held-out records', async () => {
    const { truth } = await setup();
    const dev = benchTruth(truth, 'dev');
    expect(dev.cases.every((entry) => entry.split === 'dev')).toBe(true);
    expect(dev.documents.every((entry) => entry.split === 'dev')).toBe(true);
  });

  test('a dev run refuses truth that carries held-out records', async () => {
    const { truth, documents, policy, pipeline, router } = await setup();
    await expect(
      runBench({
        projectId: 'p1',
        policy,
        router,
        pipeline,
        clock: new MemoryClock(),
        split: 'dev',
        truth,
        documents,
        configs: [qwen],
      })
    ).rejects.toBeInstanceOf(HeldOutAccessError);
    expect(router.calls).toBe(0);
  });

  test('a dev run refuses a held-out document even when the caller passes one', async () => {
    const { view, documents, policy, pipeline, router } = await setup();
    const heldOut = await fixture('held-out');
    await expect(
      runBench({
        projectId: 'p1',
        policy,
        router,
        pipeline,
        clock: new MemoryClock(),
        split: 'dev',
        truth: view,
        documents: [...documents, heldOut.documents[0]!],
        configs: [qwen],
      })
    ).rejects.toThrow(/not part of the dev split/);
    expect(router.calls).toBe(0);
  });

  test('a held-out run scores held-out truth with the evaluation purpose', async () => {
    const { view, documents, policy, pipeline, router } =
      await setup('held-out');
    const report = await runBench({
      projectId: 'p1',
      policy,
      router,
      pipeline,
      clock: new MemoryClock(),
      split: 'held-out',
      truth: view,
      documents,
      configs: [qwen],
    });
    expect(report.split).toBe('held-out');
    expect(report.results[0]?.metrics.factAccuracy).toBe(1);
  });
});
