import { expect, test } from 'vitest';
import {
  baselineModelId,
  LexicalBaselineRouter,
  qualityView,
  runBench,
  type BenchConfig,
  type BenchReport,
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

const policy = policyFor([
  { modelId: baselineModelId, host: gpuHost },
  { modelId: 'qwen3-32b', host: otherGpuHost },
]);
const baseline: BenchConfig = {
  id: 'baseline',
  extract: { modelId: baselineModelId, hostId: gpuHost.id },
  promptVersion: 'lumen-lexical-v1',
};
const qwen: BenchConfig = {
  id: 'qwen',
  extract: { modelId: 'qwen3-32b', hostId: otherGpuHost.id },
  promptVersion: 'lumen-extract-v1',
};

async function report(split: 'dev' | 'held-out'): Promise<BenchReport> {
  const { view, documents } = await fixture(split);
  const { pipeline } = await fencedPipeline(policy);
  const base = new LexicalBaselineRouter(gpuHost);
  const scripted = new ScriptedRouter(
    [descriptor('qwen3-32b', otherGpuHost)],
    perfectResponder(view)
  );
  return runBench({
    projectId: 'p1',
    policy,
    router: {
      extract: (call, pages) =>
        call.hostId === gpuHost.id
          ? base.extract(call, pages)
          : scripted.extract(call, pages),
      embed: base.embed.bind(base),
    },
    pipeline,
    clock: new MemoryClock(),
    split,
    truth: view,
    documents,
    configs: [baseline, qwen],
  });
}

test('the quality view: held-out headline, dev struggles, allowed models by host, staff-only details', async () => {
  const evaluation = await report('held-out');
  const tuning = await report('dev');
  const view = qualityView({
    policy,
    inUse: baseline.extract,
    evaluation,
    tuning,
    staff: false,
  });
  expect(view.state).toBe('ready');
  if (view.state !== 'ready') return;
  expect(view.stats.map((stat) => stat.key)).toEqual([
    'right',
    'sticksToSources',
    'speed',
  ]);
  expect(view.struggles.length).toBeGreaterThan(0);
  expect(view.struggles[0]?.tone).toBe('red');
  expect(
    view.struggles.every((item) =>
      item.action.command.startsWith('ttr research')
    )
  ).toBe(true);
  expect(view.comparison.map((group) => group.host.displayName)).toEqual([
    gpuHost.displayName,
    otherGpuHost.displayName,
  ]);
  expect(view.technical).toBeNull();
  const staff = qualityView({
    policy,
    inUse: baseline.extract,
    evaluation,
    tuning,
    staff: true,
  });
  expect(staff.state === 'ready' && staff.technical?.models.length).toBe(2);
});

test('struggles never come from a held-out report, and no report means an empty view', async () => {
  const evaluation = await report('held-out');
  const view = qualityView({
    policy,
    inUse: baseline.extract,
    evaluation,
    tuning: evaluation,
    staff: false,
  });
  expect(view.state === 'ready' && view.struggles).toEqual([]);
  expect(qualityView({ policy, inUse: baseline.extract, staff: true })).toEqual(
    { state: 'empty' }
  );
});

test('deltas compare with the previous held-out report of the same model', async () => {
  const evaluation = await report('held-out');
  const previous = structuredClone(evaluation);
  previous.results[0]!.metrics.throughputPerHour += 50;
  const view = qualityView({
    policy,
    inUse: baseline.extract,
    evaluation,
    previous,
    staff: false,
  });
  const speed =
    view.state === 'ready'
      ? view.stats.find((stat) => stat.key === 'speed')
      : undefined;
  expect(speed?.delta).toEqual({ value: -50, good: false });
});

test('a model that has left the allowlist drops out of the comparison and the staff details', async () => {
  const evaluation = await report('held-out');
  const narrowed = policyFor([{ modelId: baselineModelId, host: gpuHost }]);
  const view = qualityView({
    policy: narrowed,
    inUse: baseline.extract,
    evaluation,
    staff: true,
  });
  expect(view.state).toBe('ready');
  if (view.state !== 'ready') return;
  expect(view.comparison.map((group) => group.host.id)).toEqual([gpuHost.id]);
  expect(view.technical?.models.map((model) => model.modelId)).toEqual([
    baselineModelId,
  ]);
});
