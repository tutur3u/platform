import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { MemoryStore } from '@tuturuuu/research-core/memory';
import {
  generateDataset,
  HeldOutAccessError,
  parseFocusFlag,
} from '@tuturuuu/research-generator';
import { describe, expect, test } from 'vitest';
import {
  baselineModelId,
  cohenKappa,
  defaultPriceTable,
  errorClusters,
  estimateCost,
  f1,
  factsCsv,
  fleissKappa,
  goldAccuracy,
  goldAgreement,
  LexicalBaselineRouter,
  parseBenchReport,
  qualityScore,
  qualityWeights,
  recordReviewAnswer,
  resultsCsv,
  resultsJson,
  runBench,
  whereItStruggles,
  type BenchConfig,
  type BenchReport,
} from '../src';
import { emptyOperations } from '../src/cost';
import {
  fencedPipeline,
  fixture,
  gpuHost,
  MemoryClock,
  policyFor,
} from './helpers';

const baseline: BenchConfig = {
  id: 'baseline',
  extract: { modelId: baselineModelId, hostId: gpuHost.id },
  promptVersion: 'lumen-lexical-v1',
};

async function baselineReport(split: 'dev' | 'held-out'): Promise<BenchReport> {
  const { view, documents } = await fixture(split);
  const policy = policyFor([{ modelId: baselineModelId, host: gpuHost }]);
  const { pipeline } = await fencedPipeline(policy);
  return runBench({
    projectId: 'p1',
    policy,
    router: new LexicalBaselineRouter(gpuHost),
    pipeline,
    clock: new MemoryClock(),
    split,
    truth: view,
    documents,
    configs: [baseline],
  });
}

describe('where it struggles', () => {
  test('error clusters cover document type, language, channel and field', async () => {
    const report = await baselineReport('dev');
    const clusters = errorClusters(report, report.results[0]!);
    const dimensions = new Set(clusters.map((cluster) => cluster.dimension));
    for (const dimension of ['format', 'language', 'channel', 'field'])
      expect(dimensions.has(dimension as never), dimension).toBe(true);
    expect(clusters[0]!.mistakes).toBeGreaterThanOrEqual(
      clusters.at(-1)!.mistakes
    );
  });

  test('every struggle carries one action that ttr research generate can execute', async () => {
    const report = await baselineReport('dev');
    const items = whereItStruggles(report, report.results[0]!);
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(3);
    for (const { action, cluster } of items) {
      expect(action.kind).toBe('generate');
      if (action.kind !== 'generate') continue;
      expect(action.command).toMatch(
        /^ttr research generate --scenario compliance-finance --size 200 --seed [\w-]+ --focus [\w=,-]+$/
      );
      const focus = parseFocusFlag(action.command.split('--focus ')[1]!);
      expect(focus).toEqual(action.focus);
      // Executing the action yields files from the struggling cluster.
      const { truth } = await generateDataset({
        scenario: action.scenario,
        size: 3,
        seed: action.seed,
        focus,
      });
      const top = truth.documents.filter((doc) => !doc.parentPath);
      expect(top).toHaveLength(3);
      if (cluster.dimension === 'format')
        expect(top.every((doc) => doc.format === cluster.value)).toBe(true);
    }
  });

  test('a held-out report never feeds tuning: no clusters, no actions', async () => {
    const report = await baselineReport('held-out');
    expect(() => errorClusters(report, report.results[0]!)).toThrow(
      HeldOutAccessError
    );
    expect(() => whereItStruggles(report, report.results[0]!)).toThrow(
      HeldOutAccessError
    );
  });

  test('the baseline is deterministic and refuses a host the project does not pin', async () => {
    const first = await baselineReport('dev');
    const second = await baselineReport('dev');
    expect(second.results[0]?.metrics).toEqual(first.results[0]?.metrics);
    expect(first.results[0]?.metrics.score).toBeGreaterThan(0);
    expect(first.results[0]?.metrics.score).toBeLessThan(100);
    const router = new LexicalBaselineRouter({ ...gpuHost, id: 'elsewhere' });
    await expect(
      router.extract(
        {
          policy: policyFor([{ modelId: baselineModelId, host: gpuHost }]),
          modelId: baselineModelId,
          hostId: gpuHost.id,
          boundary: 'our-machines',
        },
        [
          {
            page: 1,
            text: 'On 2025-01-01 Alpha Bank paid 1,000 USD to Beta Ltd.',
          },
        ]
      )
    ).rejects.toThrow(/unavailable/);
  });
});

describe('composite score', () => {
  test('weights sum to one and the formula is a weighted mean scaled to 100', () => {
    const total = Object.values(qualityWeights).reduce(
      (sum, value) => sum + value,
      0
    );
    expect(total).toBeCloseTo(1, 10);
    const all = (value: number) => ({
      factAccuracy: value,
      factRecall: value,
      groundedness: value,
      entityF1: value,
      linkF1: value,
    });
    expect(qualityScore(all(1))).toBe(100);
    expect(qualityScore(all(0))).toBe(0);
    // 100 × (0.4×0.9 + 0.2×0.8 + 0.2×0.5 + 0.1×0.6 + 0.1×0.4) = 72
    expect(
      qualityScore({
        factAccuracy: 0.9,
        groundedness: 0.8,
        factRecall: 0.5,
        entityF1: 0.6,
        linkF1: 0.4,
      })
    ).toBe(72);
  });

  test('entity and link F1 is the harmonic mean of precision and recall', () => {
    // precision 2/2 = 1, recall 2/4 = 0.5, F1 = 2 × 1 × 0.5 / 1.5 = 2/3
    expect(
      f1({ truePositive: 2, falsePositive: 0, falseNegative: 2 })
    ).toBeCloseTo(2 / 3, 10);
    // precision 1/4 = 0.25, recall 1/1 = 1, F1 = 0.4
    expect(
      f1({ truePositive: 1, falsePositive: 3, falseNegative: 0 })
    ).toBeCloseTo(0.4, 10);
    expect(f1({ truePositive: 0, falsePositive: 0, falseNegative: 0 })).toBe(0);
  });
});

describe('agreement and gold', () => {
  test("Cohen's kappa matches a worked example", () => {
    const pairs: [string, string][] = [
      ...Array<[string, string]>(20).fill(['yes', 'yes']),
      ...Array<[string, string]>(5).fill(['yes', 'no']),
      ...Array<[string, string]>(10).fill(['no', 'yes']),
      ...Array<[string, string]>(15).fill(['no', 'no']),
    ];
    expect(cohenKappa(pairs)).toBeCloseTo(0.4, 10);
  });

  test("Fleiss' kappa matches the standard 10-item, 14-rater example", () => {
    const table = [
      [0, 0, 0, 0, 14],
      [0, 2, 6, 4, 2],
      [0, 0, 3, 5, 6],
      [0, 3, 9, 2, 0],
      [2, 2, 8, 1, 1],
      [7, 7, 0, 0, 0],
      [3, 2, 6, 3, 0],
      [2, 5, 3, 2, 2],
      [6, 5, 2, 1, 0],
      [0, 2, 2, 3, 7],
    ];
    const items = table.map((row) =>
      row.flatMap((count, category) =>
        Array<string>(count).fill(String(category))
      )
    );
    expect(fleissKappa(items)).toBeCloseTo(0.21, 2);
  });

  test('review answers become gold, and overlap yields agreement and checked accuracy', async () => {
    const store = new MemoryStore();
    await store.put('projects', {
      id: 'p1',
      workspaceId: 'w1',
      name: 'Lumen',
      enabled: true,
      createdAt: 0,
    });
    const facts = ['f1', 'f2', 'f3'].map((id) => ({
      id,
      projectId: 'p1',
      documentId: 'd1',
      claim: id,
      spans: [],
      confidence: 0.5,
      modelId: 'qwen3-32b',
      promptVersion: 'lumen-extract-v1',
      reviewStatus: 'pending' as const,
      entityIds: [],
    }));
    await store.insert('facts', facts);
    let n = 0;
    const answer = (
      factId: string,
      reviewerId: string,
      status: 'correct' | 'wrong'
    ) =>
      recordReviewAnswer(store, {
        id: `r${++n}`,
        projectId: 'p1',
        target: { kind: 'fact', id: factId },
        reviewerId,
        decision: { status },
        createdAt: n,
      });
    const gold = [
      await answer('f1', 'ana', 'correct'),
      await answer('f1', 'binh', 'correct'),
      await answer('f2', 'ana', 'correct'),
      await answer('f2', 'binh', 'wrong'),
      await answer('f3', 'ana', 'wrong'),
      await answer('f3', 'binh', 'wrong'),
    ];
    expect(gold[0]).toMatchObject({
      modelId: 'qwen3-32b',
      promptVersion: 'lumen-extract-v1',
    });
    const stored = (await store.list('gold', 'p1')).items;
    expect(stored).toHaveLength(6);
    const agreement = goldAgreement(stored);
    expect(agreement.overlapItems).toBe(3);
    expect(agreement.cohen?.reviewers).toEqual(['ana', 'binh']);
    expect(agreement.observedAgreement).toBeCloseTo(2 / 3, 10);
    expect(agreement.cohen?.kappa).toBeCloseTo(
      cohenKappa([
        ['correct', 'correct'],
        ['correct', 'wrong'],
        ['wrong', 'wrong'],
      ]),
      10
    );
    expect(agreement.fleiss).not.toBeNull();
    // f1 right, f3 wrong, f2 tied and not settled.
    expect(goldAccuracy(stored)).toEqual({
      settled: 2,
      right: 1,
      accuracy: 0.5,
    });
  });
});

describe('cost', () => {
  test('cost is operation counts times the checked-in price table', () => {
    const operations = {
      ...emptyOperations(),
      modelExtractCalls: 10,
      inputUnits: 4_000_000,
      outputUnits: 400_000,
      artifactReads: 1_000_000,
      artifactWrites: 1_000_000,
      resultWrites: 1_000_000,
    };
    const own = estimateCost(operations, {
      modelId: 'qwen3-32b',
      host: gpuHost,
    });
    expect(own.usd).toBeCloseTo(0.36 + 4.5 + 1, 6);
    const gateway = {
      id: 'gw',
      displayName: 'Open models via the AI gateway',
      kind: 'gateway-routed-third-party' as const,
    };
    expect(
      estimateCost(operations, { modelId: 'qwen3-32b', host: gateway })
    ).toMatchObject({ usd: null, unpriced: ['gw/qwen3-32b'] });
    const priced = estimateCost(
      operations,
      { modelId: 'qwen3-32b', host: gateway },
      {
        ...defaultPriceTable,
        models: {
          'gw/qwen3-32b': {
            inputPerMillionTokens: 0.2,
            outputPerMillionTokens: 0.6,
          },
        },
      }
    );
    // 1M input tokens × 0.2 + 0.1M output tokens × 0.6 + storage 5.86
    expect(priced.usd).toBeCloseTo(0.2 + 0.06 + 5.86, 6);
  });
});

describe('export', () => {
  test('CSV goes through csv-safe and JSON round-trips', async () => {
    const report = await baselineReport('dev');
    report.results[0]!.host = {
      ...report.results[0]!.host,
      displayName: '=HYPERLINK("x")',
    };
    const csv = resultsCsv(report);
    expect(csv.split('\r\n')[0]).toBe(
      'split,config,model,host,host_name,host_kind,status,stop_reason,score,fact_accuracy,fact_recall,groundedness,entity_f1,link_f1,throughput_per_hour,documents,model_calls,cost_usd,unpriced'
    );
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(factsCsv(report).split('\r\n').length).toBeGreaterThan(5);
    const parsed = parseBenchReport(JSON.parse(resultsJson(report)));
    expect(parsed.results[0]?.metrics).toEqual(report.results[0]?.metrics);
    expect(() =>
      parseBenchReport({ version: 'x', split: 'train', results: [] })
    ).toThrow();
  });
});

const forbidden =
  /(?:\bfrom\s+|\bimport\s*\(?\s*)['"](node:[^'"]+|fs|path|os|child_process|next(\/[^'"]*)?|react(-dom)?(\/[^'"]*)?|cloudflare:[^'"]+|@cloudflare\/[^'"]+|@tuturuuu\/research-cloudflare)['"]/;

test('bench sources import no Node, Next, React or Cloudflare runtime', async () => {
  for (const sample of [
    "import 'node:fs';",
    "await import('react')",
    "export { x } from '@tuturuuu/research-cloudflare';",
  ])
    expect(forbidden.test(sample), sample).toBe(true);
  const root = join(import.meta.dirname, '..', 'src');
  const files = (await readdir(root)).filter((file) => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) {
    const source = await readFile(join(root, file), 'utf8');
    expect(forbidden.test(source), relative(root, file)).toBe(false);
    expect(/\b(process\.|Buffer\.|require\(|fetch\()/.test(source), file).toBe(
      false
    );
  }
});
