import {
  linkEvidence,
  PipelineInputError,
  policyAllowsModelHost,
  sha256,
  validateSourcePages,
  type Clock,
  type ExtractionCandidate,
  type ModelHost,
  type ModelRouter,
  type PipelineRun,
  type PipelineStore,
  type ProjectPolicy,
  type SourcePage,
} from '@tuturuuu/research-core';
import type { TruthView } from '@tuturuuu/research-generator';
import { emptyOperations, estimateCost, type PriceTable } from './cost';
import { aggregateMetrics } from './metrics';
import { missedDocument, scoreDocument, truthSets, TruthIndex } from './score';
import { assertBenchTruth } from './splits';
import type {
  BenchConfig,
  BenchDocument,
  BenchLimits,
  BenchReport,
  BenchSplit,
  BenchStopReason,
  ConfigResult,
  DocumentResult,
  OperationCounts,
} from './types';

export const benchVersion = 'lumen-bench-v1';

export const defaultBenchLimits: BenchLimits = {
  maxDocuments: 2_000,
  maxModelCalls: 5_000,
  attemptsPerDocument: 2,
  maxPagesPerDocument: 24,
  maxTextUnitsPerDocument: 12_000,
};

/** Hard ceilings a caller cannot raise. */
export const benchLimitCeilings: BenchLimits = {
  maxDocuments: 10_000,
  maxModelCalls: 25_000,
  attemptsPerDocument: 3,
  maxPagesPerDocument: 24,
  maxTextUnitsPerDocument: 12_000,
};

export class BenchModelNotAllowed extends Error {
  constructor(readonly model: { modelId: string; hostId: string }) {
    super(
      `Model ${model.modelId} on host ${model.hostId} is not on this project's allowlist`
    );
    this.name = 'BenchModelNotAllowed';
  }
}

export interface BenchRunOptions {
  projectId: string;
  policy: ProjectPolicy;
  router: ModelRouter;
  /** Lane 2 execution control: model calls run only while this fence stays open at one epoch. */
  pipeline: Pick<PipelineStore, 'getFence'>;
  clock: Clock;
  split: BenchSplit;
  /** Ground truth restricted to `split` (see `benchTruth`). */
  truth: TruthView;
  documents: readonly BenchDocument[];
  configs: readonly BenchConfig[];
  limits?: Partial<BenchLimits>;
  prices?: PriceTable;
}

export function resolveBenchLimits(
  limits: Partial<BenchLimits> = {}
): BenchLimits {
  const resolved = { ...defaultBenchLimits };
  for (const key of Object.keys(defaultBenchLimits) as (keyof BenchLimits)[]) {
    const value = limits[key];
    if (value === undefined) continue;
    if (
      !Number.isSafeInteger(value) ||
      value < 1 ||
      value > benchLimitCeilings[key]
    )
      throw new RangeError(`Invalid bench limit ${key}`);
    resolved[key] = value;
  }
  return resolved;
}

function hostFor(policy: ProjectPolicy, config: BenchConfig): ModelHost {
  const { modelId, hostId } = config.extract;
  if (!policyAllowsModelHost(policy, modelId, hostId))
    throw new BenchModelNotAllowed(config.extract);
  const entry = policy.allowedModels.find(
    (item) => item.modelId === modelId && item.host.id === hostId
  );
  return (entry as { host: ModelHost }).host;
}

class Admission {
  calls = 0;
  stopped?: BenchStopReason;

  constructor(
    private readonly options: BenchRunOptions,
    private readonly limits: BenchLimits,
    private readonly epoch: number
  ) {}

  /** Checked before every model call: allowlist and host pin, run budget, then the stop fence. */
  async admit(config: BenchConfig): Promise<boolean> {
    if (this.stopped) return false;
    const { policy, pipeline, projectId } = this.options;
    if (
      !policyAllowsModelHost(
        policy,
        config.extract.modelId,
        config.extract.hostId
      )
    )
      throw new BenchModelNotAllowed(config.extract);
    if (this.calls >= this.limits.maxModelCalls) {
      this.stopped = 'run-budget';
      return false;
    }
    const fence = await pipeline.getFence(projectId);
    if (!fence?.enabled || fence.epoch !== this.epoch) {
      this.stopped = 'fence-closed';
      return false;
    }
    this.calls++;
    return true;
  }
}

function units(pages: readonly SourcePage[]): number {
  return pages.reduce((sum, page) => sum + page.text.length, 0);
}

/** A document that produced no facts. Unless it was never run, every truth item on it counts as missed. */
function emptyDocument(
  index: TruthIndex,
  path: string,
  outcome: DocumentResult['outcome'],
  attempts: number,
  field: string = outcome
): DocumentResult {
  const counted = outcome !== 'not-run';
  const truth = counted
    ? truthSets(index, path)
    : { entities: new Set(), links: new Set() };
  const facts = counted ? missedDocument(index, path, field) : [];
  return {
    path,
    outcome,
    attempts,
    candidates: 0,
    grounded: 0,
    supported: 0,
    predictedFacts: 0,
    predictedRight: 0,
    facts,
    entities: {
      truePositive: 0,
      falsePositive: 0,
      falseNegative: truth.entities.size,
    },
    links: {
      truePositive: 0,
      falsePositive: 0,
      falseNegative: truth.links.size,
    },
  };
}

async function benchRun(
  options: BenchRunOptions,
  config: BenchConfig,
  path: string
): Promise<PipelineRun> {
  return {
    id: await sha256(JSON.stringify([benchVersion, config.id, path])),
    projectId: options.projectId,
    documentId: path,
    sourceRevision: path,
    boundary: options.policy.dataBoundary,
    extractModelId: config.extract.modelId,
    extractHostId: config.extract.hostId,
    embedModelId: '',
    embedHostId: '',
    promptVersion: config.promptVersion,
    epoch: 0,
    stage: 'link',
    attempt: 1,
    leasedUntil: 0,
    status: 'running',
  };
}

async function runDocument(
  options: BenchRunOptions,
  limits: BenchLimits,
  admission: Admission,
  index: TruthIndex,
  config: BenchConfig,
  document: BenchDocument,
  operations: OperationCounts
): Promise<DocumentResult | null> {
  if (!document.pages)
    return emptyDocument(
      index,
      document.path,
      'unreadable',
      0,
      document.status ?? 'unreadable'
    );
  let pages: SourcePage[];
  try {
    pages = validateSourcePages(document.pages);
  } catch {
    pages = [];
  }
  if (
    pages.length === 0 ||
    pages.length > limits.maxPagesPerDocument ||
    units(pages) > limits.maxTextUnitsPerDocument
  )
    return emptyDocument(index, document.path, 'over-limit', 0);

  let candidates: ExtractionCandidate[] | undefined;
  let attempts = 0;
  let outcome: DocumentResult['outcome'] = 'failed';
  while (attempts < limits.attemptsPerDocument) {
    if (!(await admission.admit(config))) {
      if (attempts === 0) return null;
      break;
    }
    attempts++;
    operations.modelExtractCalls++;
    operations.artifactReads++;
    operations.inputUnits += units(pages);
    try {
      candidates = await options.router.extract(
        {
          policy: options.policy,
          modelId: config.extract.modelId,
          hostId: config.extract.hostId,
          boundary: options.policy.dataBoundary,
        },
        pages,
        config.promptVersion
      );
      break;
    } catch (error) {
      if (error instanceof PipelineInputError) {
        outcome = 'invalid-output';
        break;
      }
    }
  }
  if (!candidates)
    return emptyDocument(index, document.path, outcome, attempts);
  operations.outputUnits += candidates.reduce(
    (sum, candidate) => sum + candidate.claim.length + candidate.quote.length,
    0
  );
  let graph;
  try {
    graph = await linkEvidence(
      await benchRun(options, config, document.path),
      pages,
      candidates
    );
  } catch {
    return emptyDocument(index, document.path, 'invalid-output', attempts);
  }
  operations.artifactWrites++;
  operations.resultWrites++;
  return {
    outcome: 'scored',
    attempts,
    ...scoreDocument(index, {
      path: document.path,
      pages,
      graph,
      candidates: candidates.length,
    }),
  };
}

/**
 * Runs each allowlisted configuration over the split's documents. Every model
 * call is admitted against the allowlist and host pin, a run-wide call budget,
 * a per-document attempt cap and the project's stop fence at the epoch the
 * run opened with. A closed fence or an exhausted budget stops the run; the
 * report marks unrun documents `not-run` and keeps what was scored.
 */
export async function runBench(options: BenchRunOptions): Promise<BenchReport> {
  const limits = resolveBenchLimits(options.limits);
  assertBenchTruth(options.truth, options.split);
  if (options.configs.length === 0) throw new RangeError('No models to bench');
  const hosts = options.configs.map((config) =>
    hostFor(options.policy, config)
  );
  const startedAt = options.clock.now();
  const fence = await options.pipeline.getFence(options.projectId);
  const admission = new Admission(options, limits, fence?.epoch ?? -1);
  if (!fence?.enabled) admission.stopped = 'fence-closed';
  const index = new TruthIndex(options.truth);
  // A document outside the split's truth is refused, so a dev run can never
  // read a held-out file even when a caller passes one.
  const outside = options.documents.find(
    (doc) => !index.documents.has(doc.path)
  );
  if (outside)
    throw new RangeError(
      `Document ${outside.path} is not part of the ${options.split} split`
    );
  const provided = new Map(options.documents.map((doc) => [doc.path, doc]));
  const paths = [
    ...new Set([...provided.keys(), ...index.mentionedPaths()]),
  ].sort();
  const selected = paths.slice(0, limits.maxDocuments);

  const results: ConfigResult[] = [];
  for (const [position, config] of options.configs.entries()) {
    const host = hosts[position] as ModelHost;
    const operations = emptyOperations();
    const configStart = options.clock.now();
    const documents: DocumentResult[] = [];
    for (const path of selected) {
      const document = provided.get(path);
      const result = admission.stopped
        ? null
        : document
          ? await runDocument(
              options,
              limits,
              admission,
              index,
              config,
              document,
              operations
            )
          : emptyDocument(index, path, 'unreadable', 0, 'not-read');
      documents.push(result ?? emptyDocument(index, path, 'not-run', 0));
    }
    const elapsedMs = options.clock.now() - configStart;
    results.push({
      config,
      host,
      status: admission.stopped ? 'stopped' : 'completed',
      ...(admission.stopped ? { stopReason: admission.stopped } : {}),
      documents,
      metrics: aggregateMetrics(documents, elapsedMs),
      operations,
      cost: estimateCost(
        operations,
        { modelId: config.extract.modelId, host },
        options.prices
      ),
      elapsedMs,
    });
  }
  return {
    version: benchVersion,
    projectId: options.projectId,
    split: options.split,
    dataset: {
      scenario: options.truth.scenario,
      seed: options.truth.seed,
      generatorVersion: options.truth.version,
    },
    startedAt,
    finishedAt: options.clock.now(),
    results,
  };
}
