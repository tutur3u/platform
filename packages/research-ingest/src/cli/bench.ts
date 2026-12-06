import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type {
  DatasetSplit,
  ProjectPolicy,
  SourcePage,
} from '@tuturuuu/research-core';
import {
  MemoryBlobStore,
  MemoryClock,
  MemoryPipelineStore,
  MemoryStore,
} from '@tuturuuu/research-core/memory';
import {
  benchTruth,
  factsCsv,
  parseBenchReport,
  parseBenchSplit,
  resultsCsv,
  resultsJson,
  runBench,
  whereItStruggles,
  type BenchDocument,
  type BenchReport,
} from '@tuturuuu/research-bench';
import type { DatasetManifest, TruthView } from '@tuturuuu/research-generator';
import {
  parseProfileConfig,
  realDataAllowed,
  realDataRefusal,
} from '@tuturuuu/research-onprem';
import { flattenIngested, IngestRun } from '../ingest';
import { RandomIdentity, StopFilePipelineStore } from '../node';
import { defaultIngestLimits } from '../types';
import {
  benchAllowlist,
  benchConfigs,
  benchRouter,
  parseBenchConfig,
} from './bench-config';
import { operatorConfigPath } from './bench-paths';
import {
  assertDatasetRoot,
  readDatasetFile,
  readDatasetMember,
} from './dataset-files';
import { bindBenchToProfile, SyntheticOnlyFence } from './models-binding';
import {
  parseOperatorJson,
  readCheckedOperatorFile,
  readOperatorProfile,
} from './onprem';
import { projectFlag } from './project-flag';
import {
  readDenylist,
  type CliIo,
  type parseArgs as ParseArgs,
} from './commands';

type Parse = typeof ParseArgs;

export const benchHelp = `  bench run --data <dir> --split dev|held-out --config <file> [--profile-config <profile>] [--models <m[@host],...>]
            [--out <dir>] [--max-calls <n>] [--max-documents <n>]
      Score allowlisted models on one split of a generated dataset, locally. --config lists
      each model on its real serving host (see the runbook); remote endpoints must bind to
      registered hosts in --profile-config and remain fenced to generated datasets until
      realDataAllowed() is true. The dev split reads only dev files and truth/tuning.json;
      held-out reads only held-out files and truth/held-out.json. Create <out>/STOP to halt
      model calls. Writes <out>/report.json.
  export --from <report.json> [--out <dir>] [--format json|csv|both]
      Write results.json, results.csv and facts.csv (CSV cells are formula-escaped).
`;

function flag(
  flags: Map<string, string | true>,
  name: string
): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

function positiveInt(
  value: string | undefined,
  name: string
): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new TypeError(`${name} must be a positive integer`);
  return parsed;
}

async function writeOwnerOnly(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, text, { mode: 0o600 });
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}

async function readDatasetJson(root: string, path: string): Promise<unknown> {
  return JSON.parse(
    (await readDatasetFile(root, path)).toString('utf8')
  ) as unknown;
}

/** Reads the requested split's files through the local ingest readers, in memory. */
async function readSplit(
  root: string,
  manifest: DatasetManifest,
  split: DatasetSplit,
  projectId: string,
  io: CliIo,
  fence: SyntheticOnlyFence | null
): Promise<BenchDocument[]> {
  const store = new MemoryStore();
  const blobs = new MemoryBlobStore();
  const run = new IngestRun(
    {
      store,
      blobs,
      clock: new MemoryClock(io.now()),
      identity: new RandomIdentity(),
      recognizer: null,
    },
    { actorId: 'ttr-research-bench' }
  );
  const documents: BenchDocument[] = [];
  for (const file of manifest.files) {
    if (file.split !== split) continue;
    if (typeof file.path !== 'string')
      throw new TypeError(
        `Manifest path is not a dataset file under files/: ${String(file.path)}`
      );
    const bytes = new Uint8Array(await readDatasetMember(root, file.path));
    await fence?.check(file.path, bytes);
    const result = await run.ingest({
      projectId,
      name: file.path,
      bytes,
      split,
    });
    for (const entry of flattenIngested([result])) {
      let pages: SourcePage[] | null = null;
      if (entry.preparedBlobKey) {
        const prepared = await blobs.get(
          projectId,
          entry.preparedBlobKey,
          defaultIngestLimits.maxFileBytes
        );
        if (prepared)
          pages = JSON.parse(
            new TextDecoder().decode(prepared)
          ) as SourcePage[];
      }
      documents.push({ path: entry.path, pages, status: entry.status });
    }
  }
  return documents;
}

export async function runBenchCommand(
  argv: readonly string[],
  io: CliIo,
  parseArgs: Parse
): Promise<number> {
  const [action, ...rest] = argv;
  if (action !== 'run')
    throw new TypeError(
      'Usage: ttr research bench run --data <dir> --split dev|held-out --config <file>'
    );
  const { flags } = parseArgs(rest);
  const data = flag(flags, '--data');
  const configFile = flag(flags, '--config');
  if (!data)
    throw new TypeError(
      '--data <dir> is required (a ttr research generate output)'
    );
  if (!configFile)
    throw new TypeError(
      '--config <file> is required: it lists the allowed models on their hosts'
    );
  const split = parseBenchSplit(flag(flags, '--split') ?? '');
  const root = resolve(io.cwd, data);
  const out = resolve(
    io.cwd,
    flag(flags, '--out') ?? join('research-out', `bench-${split}-${io.now()}`)
  );
  const projectId = projectFlag(flag(flags, '--project'));
  await operatorConfigPath(resolve(io.cwd, configFile), {
    data: root,
    out,
  });
  let config = parseBenchConfig(
    parseOperatorJson(
      (await readCheckedOperatorFile(io, configFile, '--config')).text,
      '--config'
    )
  );
  const hasRemote = config.endpoints.some(
    (endpoint) => !('baseline' in endpoint)
  );
  const profileFile = flag(flags, '--profile-config');
  if (hasRemote) {
    if (!profileFile) {
      const prefix = realDataAllowed() ? '' : `${realDataRefusal()} `;
      throw new TypeError(
        `${prefix}bench run with remote endpoints needs --profile-config <profile config>: model endpoints must be hosts registered there (ttr research node add --register, or clientEndpoints)`
      );
    }
    await operatorConfigPath(
      resolve(io.cwd, profileFile),
      { data: root, out },
      '--profile-config'
    );
    const { config: rawProfile } = await readOperatorProfile(
      io,
      profileFile,
      out,
      '--profile-config'
    );
    config = bindBenchToProfile(config, parseProfileConfig(rawProfile));
  }
  const configs = benchConfigs(config, flag(flags, '--models'));

  await assertDatasetRoot(root);
  const manifest = (await readDatasetJson(
    root,
    'manifest.json'
  )) as DatasetManifest;
  if (!Array.isArray(manifest.files))
    throw new TypeError('Invalid manifest.json');
  const splitFiles = manifest.files
    .filter((file) => file.split === split)
    .map((file) => {
      if (typeof file.path !== 'string')
        throw new TypeError(
          `Manifest path is not a dataset file under files/: ${String(file.path)}`
        );
      return file.path;
    });
  // Refuses before any model call unless every split file is generator output.
  const fence = hasRemote
    ? await SyntheticOnlyFence.open({
        root,
        files: splitFiles,
        denylist: await readDenylist(io),
        read: async (name) =>
          new Uint8Array(await readDatasetMember(root, name)),
        command: 'bench run',
      })
    : null;
  // Dev never opens the held-out truth file, so tuning cannot see it.
  const truthFile = split === 'dev' ? 'tuning.json' : 'held-out.json';
  const truth = benchTruth(
    (await readDatasetJson(root, `truth/${truthFile}`)) as TruthView,
    split
  );
  const documents = await readSplit(
    root,
    manifest,
    split,
    projectId,
    io,
    fence
  );

  const store = new MemoryStore();
  await store.put('projects', {
    id: projectId,
    workspaceId: 'local',
    name: projectId,
    enabled: true,
    createdAt: io.now(),
  });
  const policy: ProjectPolicy = {
    projectId,
    dataBoundary: config.boundary,
    allowedModels: benchAllowlist(config),
    embedAllowedApps: [],
  };
  await store.put('policies', policy);
  const maxModelCalls = positiveInt(flag(flags, '--max-calls'), '--max-calls');
  const maxDocuments = positiveInt(
    flag(flags, '--max-documents'),
    '--max-documents'
  );
  const memoryPipeline = new MemoryPipelineStore(store);
  await memoryPipeline.setFence(projectId, 0, 1);
  const report = await runBench({
    projectId,
    policy,
    router: benchRouter(config, io.env, io.request),
    pipeline: new StopFilePipelineStore(memoryPipeline, join(out, 'STOP')),
    clock: { now: io.now },
    split,
    truth,
    documents,
    configs,
    limits: {
      ...(maxModelCalls ? { maxModelCalls } : {}),
      ...(maxDocuments ? { maxDocuments } : {}),
    },
  });
  await writeOwnerOnly(join(out, 'report.json'), resultsJson(report));
  printReport(report, io);
  io.stdout(`Report: ${join(out, 'report.json')}\n`);
  return report.results.some((result) => result.status === 'stopped') ? 3 : 0;
}

function percent(rate: number): string {
  return `${Math.round(rate * 100)}`;
}

function printReport(report: BenchReport, io: CliIo): void {
  io.stdout(
    `Bench ${report.split} split, ${report.dataset.scenario} seed ${report.dataset.seed}\n`
  );
  for (const result of report.results) {
    const m = result.metrics;
    io.stdout(
      `  ${result.config.id} on ${result.host.displayName}: score ${m.score}/100, right ${percent(m.factAccuracy)} in 100, ` +
        `sticks to sources ${percent(m.groundedness)} in 100, recall ${percent(m.factRecall)}, entity F1 ${m.entityF1.toFixed(2)}, ` +
        `link F1 ${m.linkF1.toFixed(2)}, ${m.throughputPerHour} files/h, ${result.operations.modelExtractCalls} calls, ` +
        `cost ${result.cost.usd === null ? `unpriced (${result.cost.unpriced.join(', ')})` : `$${result.cost.usd}`}` +
        `${result.status === 'stopped' ? ` [stopped: ${result.stopReason}]` : ''}\n`
    );
    if (report.split !== 'dev') continue;
    for (const { cluster, action } of whereItStruggles(report, result))
      io.stdout(
        `    Struggles with ${cluster.id} (${cluster.mistakes} mistakes, mostly ${cluster.topField}): ${action.command}\n`
      );
  }
}

export async function runExportCommand(
  argv: readonly string[],
  io: CliIo,
  parseArgs: Parse
): Promise<number> {
  const { flags } = parseArgs(argv);
  const from = flag(flags, '--from');
  if (!from) throw new TypeError('--from <report.json> is required');
  const format = flag(flags, '--format') ?? 'both';
  if (!['json', 'csv', 'both'].includes(format))
    throw new TypeError('--format must be json, csv or both');
  const source = resolve(io.cwd, from);
  const report = parseBenchReport(await readJson(source));
  const out = resolve(io.cwd, flag(flags, '--out') ?? dirname(source));
  const written: string[] = [];
  if (format !== 'csv') {
    await writeOwnerOnly(join(out, 'results.json'), resultsJson(report));
    written.push(join(out, 'results.json'));
  }
  if (format !== 'json') {
    await writeOwnerOnly(join(out, 'results.csv'), `${resultsCsv(report)}\r\n`);
    await writeOwnerOnly(join(out, 'facts.csv'), `${factsCsv(report)}\r\n`);
    written.push(join(out, 'results.csv'), join(out, 'facts.csv'));
  }
  io.stdout(
    `Exported ${report.results.length} result(s):\n${written.map((path) => `  ${path}\n`).join('')}`
  );
  return 0;
}
