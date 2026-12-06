import {
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { DatasetSplit, ProjectPolicy } from '@tuturuuu/research-core';
import {
  MemoryClock,
  MemoryPipelineStore,
  MemoryStore,
} from '@tuturuuu/research-core/memory';
import {
  defaultScenario,
  focusFlag,
  generateDataset,
  generatorVersion,
  parseFocusFlag,
  resolveScenario,
  selectSplits,
  tuningView,
  type DatasetManifest,
} from '@tuturuuu/research-generator';
import { IngestRun, summarizeIngest, type IngestedFile } from '../ingest';
import {
  FileBlobStore,
  RandomIdentity,
  StopFilePipelineStore,
  walkFiles,
} from '../node';
import { BoundedRecognizer } from '../recognizer';
import { defaultIngestLimits } from '../types';
import { parseProfileConfig } from '@tuturuuu/research-onprem';
import {
  allowlistFromConfig,
  HostRoutedRecognitionRouter,
  parseModelsConfig,
} from './models-config';
import { bindModelsToProfile, SyntheticOnlyFence } from './models-binding';
import { benchHelp, runBenchCommand, runExportCommand } from './bench';
import { inputDirectories, operatorConfigPath } from './bench-paths';
import {
  datasetMetadata,
  IngestFileLimitError,
  isHeldOutTruth,
  isInsideTruth,
  isRootMetadata,
  readOptionalManifest,
  readWalkedIngestFile,
} from './dataset-files';
import {
  onPremHelp,
  parseOperatorJson,
  readCheckedOperatorFile,
  readOperatorProfile,
  runNodeCommand,
  runUpCommand,
} from './onprem';
import { projectFlag } from './project-flag';

export interface CliIo {
  /** Directory that relative path arguments resolve from (the caller's, not the checkout's). */
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Readonly<Record<string, string | undefined>>;
  now: () => number;
  request?: (url: string, init: RequestInit) => Promise<Response>;
}

export const researchHelp = `ttr research <command>

  link <checkout>
      Record the trusted platform checkout ttr research runs from (or set TTR_RESEARCH_ROOT).
  generate --scenario <pack> --size <n> [--seed <seed>] [--out <dir>] [--focus <facets>]
      Generate synthetic files with known ground truth (default pack: ${defaultScenario}).
      Writes files/, manifest.json, truth/tuning.json (train + dev) and truth/held-out.json.
      --focus keeps only matching files, e.g. format=png-scan,noise=rotated (facets:
      format, language, channel, fact, noise).
  ingest <path> [--out <dir>] [--models <file> --config <profile>] [--target local|cloudflare]
      Read every file under <path> into local adapters. Nothing is dropped: unknown or
      unreadable files are stored, hashed and flagged. Create <out>/STOP to halt model calls.
      --models endpoints must be hosts registered in the --config profile. Until origin
      Access, on-prem erasure and race-free ingest reads exist, --models reads only a
      generated dataset.
${benchHelp}${onPremHelp}`;

const valueFlags = new Set([
  '--scenario',
  '--size',
  '--seed',
  '--out',
  '--models',
  '--target',
  '--project',
  '--focus',
  '--data',
  '--split',
  '--config',
  '--profile-config',
  '--max-calls',
  '--max-documents',
  '--from',
  '--format',
  '--profile',
  '--write',
  '--id',
  '--name',
  '--hostname',
  '--server',
  '--register',
  '--rotation-owner',
  '--token-duration-hours',
]);

export function parseArgs(argv: readonly string[]): {
  positional: string[];
  flags: Map<string, string | true>;
} {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] as string;
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    // Split at the first '=' only, so a value keeps every later '='.
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg : arg.slice(0, equals);
    const inline = equals === -1 ? undefined : arg.slice(equals + 1);
    if (inline !== undefined) flags.set(name, inline);
    else if (valueFlags.has(name)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--'))
        throw new TypeError(`${name} needs a value`);
      flags.set(name, value);
      index++;
    } else flags.set(name, true);
  }
  return { positional, flags };
}

function stringFlag(
  flags: Map<string, string | true>,
  name: string
): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

async function emptyOrMissing(directory: string): Promise<boolean> {
  try {
    return (await readdir(directory)).length === 0;
  } catch {
    return true;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export async function readDenylist(io: CliIo): Promise<string[]> {
  const file = io.env.RESEARCH_GENERATOR_DENYLIST_FILE;
  if (!file) return [];
  return (await readFile(resolve(io.cwd, file), 'utf8'))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

export async function runGenerate(
  argv: readonly string[],
  io: CliIo
): Promise<number> {
  const { flags } = parseArgs(argv);
  const scenario = resolveScenario(
    stringFlag(flags, '--scenario') ?? defaultScenario
  ).id;
  const size = Number(stringFlag(flags, '--size') ?? '');
  if (!Number.isSafeInteger(size))
    throw new TypeError('--size <n> is required');
  const seed = stringFlag(flags, '--seed') ?? '1';
  const focusText = stringFlag(flags, '--focus');
  const focus = focusText ? parseFocusFlag(focusText) : undefined;
  const out = resolve(
    io.cwd,
    stringFlag(flags, '--out') ??
      join('research-data', `${scenario}-${seed}-${size}`)
  );
  if (!(await emptyOrMissing(out)))
    throw new TypeError(`Output directory is not empty: ${out}`);
  const { files, truth, manifest } = await generateDataset({
    scenario,
    size,
    seed,
    denylist: await readDenylist(io),
    ...(focus ? { focus } : {}),
  });
  for (const file of files) {
    const target = join(out, ...file.path.split('/'));
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, file.bytes, { mode: 0o600 });
  }
  await writeJson(join(out, 'manifest.json'), manifest);
  await writeJson(join(out, 'truth', 'tuning.json'), tuningView(truth));
  await writeJson(
    join(out, 'truth', 'held-out.json'),
    selectSplits(truth, ['held-out'], 'evaluation')
  );
  io.stdout(
    `Generated ${files.length} files (${manifest.splitCounts.train} train, ${manifest.splitCounts.dev} dev, ${manifest.splitCounts['held-out']} held-out) ` +
      `with ${truth.facts.length} facts, seed ${seed}, ${generatorVersion}${focus ? `, focus ${focusFlag(focus)}` : ''}\n${out}\n`
  );
  return 0;
}

async function loadManifest(root: string): Promise<Map<string, DatasetSplit>> {
  const raw = await readOptionalManifest(
    root,
    defaultIngestLimits.maxFileBytes
  );
  if (raw === null) return new Map();
  try {
    const manifest = JSON.parse(raw) as DatasetManifest;
    if (!Array.isArray(manifest.files)) return new Map();
    return new Map(manifest.files.map((file) => [file.path, file.split]));
  } catch {
    return new Map();
  }
}

function cloudflarePlan(io: CliIo): number {
  io.stdout(
    `${JSON.stringify(
      {
        target: 'cloudflare',
        writes: 'none',
        note: 'Config only. ttr research does not create or write Cloudflare resources; the research pipeline Worker owns hosted ingest.',
        bindings: {
          blobs: 'R2 bucket (RESEARCH_FILES)',
          store: 'D1 research project store',
          queue: 'research pipeline queue',
        },
      },
      null,
      2
    )}\n`
  );
  return 0;
}

/** The operator's profile config whose registered hosts `--models` may use. */
async function registeredProfile(
  io: CliIo,
  file: string,
  root: string,
  out: string
) {
  await operatorConfigPath(
    resolve(io.cwd, file),
    { data: await inputDirectories(root), out },
    '--config'
  );
  const { config } = await readOperatorProfile(io, file, out);
  return parseProfileConfig(config);
}

export async function runIngest(
  argv: readonly string[],
  io: CliIo
): Promise<number> {
  const { positional, flags } = parseArgs(argv);
  if (stringFlag(flags, '--target') === 'cloudflare') return cloudflarePlan(io);
  if ((stringFlag(flags, '--target') ?? 'local') !== 'local')
    throw new TypeError('--target must be local or cloudflare');
  const input = positional[0];
  if (!input)
    throw new TypeError('ttr research ingest <path> needs a file or directory');
  const root = resolve(io.cwd, input);
  const realRoot = await realpath(root).catch(() => root);
  if (isHeldOutTruth(root) || isHeldOutTruth(realRoot))
    throw new TypeError('Held-out truth is never ingested');
  // Inside truth/, generated names lose their truth/ prefix, so refuse the input itself.
  if (isInsideTruth(root) || isInsideTruth(realRoot))
    throw new TypeError(
      `Dataset truth is never ingested: ${input} is inside a truth/ directory`
    );
  const out = resolve(
    io.cwd,
    stringFlag(flags, '--out') ?? join('research-out', `ingest-${io.now()}`)
  );
  const projectId = projectFlag(stringFlag(flags, '--project'));
  const modelsFile = stringFlag(flags, '--models');
  const profileFile = stringFlag(flags, '--config');
  const modelsPath = modelsFile
    ? await operatorConfigPath(
        resolve(io.cwd, modelsFile),
        { data: await inputDirectories(root), out },
        '--models'
      )
    : null;
  if (modelsPath && !profileFile)
    throw new TypeError(
      'ingest --models needs --config <profile config>: model endpoints must be hosts registered there (ttr research node add --register, or clientEndpoints)'
    );
  const models =
    modelsFile && modelsPath && profileFile
      ? bindModelsToProfile(
          parseModelsConfig(
            parseOperatorJson(
              (await readCheckedOperatorFile(io, modelsFile, '--models')).text,
              '--models'
            )
          ),
          await registeredProfile(io, profileFile, root, out)
        )
      : null;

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
    dataBoundary: models?.boundary ?? 'our-machines',
    allowedModels: models ? allowlistFromConfig(models) : [],
    embedAllowedApps: [],
  };
  await store.put('policies', policy);
  const memoryPipeline = new MemoryPipelineStore(store);
  await memoryPipeline.setFence(projectId, 0, 1);
  const pipeline = new StopFilePipelineStore(memoryPipeline, join(out, 'STOP'));
  const splits = await loadManifest(root);
  const { files, skipped } = await walkFiles(
    root,
    defaultIngestLimits.maxRunFiles
  );
  const metadata = datasetMetadata(files.map((file) => file.name));
  const paths = new Map(files.map((file) => [file.name, file.path]));
  // Refuses before any model call unless every file is generator output.
  const fence = models
    ? await SyntheticOnlyFence.open({
        root,
        files: files
          .filter(
            (file) =>
              !metadata.has(file.name) &&
              file.size <= defaultIngestLimits.maxFileBytes
          )
          .map((file) => file.name),
        denylist: await readDenylist(io),
        read: async (name) =>
          new Uint8Array(await readFile(paths.get(name) as string)),
      })
    : null;
  const recognizer = models
    ? await BoundedRecognizer.open({
        router: new HostRoutedRecognitionRouter(models, io.env, io.request),
        policy,
        models: {
          ...(models.ocr ? { ocr: models.ocr } : {}),
          ...(models.transcribe ? { transcribe: models.transcribe } : {}),
        },
        pipeline,
        limits: defaultIngestLimits,
      })
    : null;

  const clock = new MemoryClock(io.now());
  const run = new IngestRun(
    {
      store,
      blobs: new FileBlobStore(join(out, 'blobs')),
      clock,
      identity: new RandomIdentity(),
      recognizer,
    },
    { actorId: 'ttr-research-cli' }
  );
  const results: IngestedFile[] = [];
  for (const file of files) {
    // The input root's own manifest.json and truth/ are never ingested, dataset or not.
    if (isRootMetadata(file.name)) continue;
    if (metadata.has(file.name)) {
      skipped.push(`${file.name} (dataset truth or manifest, not ingested)`);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await readWalkedIngestFile(
        root,
        file,
        defaultIngestLimits.maxFileBytes
      );
    } catch (error) {
      if (error instanceof IngestFileLimitError) {
        results.push({
          path: file.name,
          status: 'rejected',
          sha256: '',
          byteSize: error.byteSize,
          pages: 0,
          segments: 0,
          truncated: false,
          warnings: ['limit:maxFileBytes'],
          children: [],
        });
        continue;
      }
      throw error;
    }
    await fence?.check(file.name, bytes);
    results.push(
      await run.ingest({
        projectId,
        name: file.name,
        bytes,
        split: splits.get(file.name),
      })
    );
  }
  const summary = summarizeIngest(results);
  const documents = [];
  for (let page = await store.list('documents', projectId, { limit: 100 }); ;) {
    documents.push(...page.items);
    if (!page.next) break;
    page = await store.list('documents', projectId, {
      limit: 100,
      after: page.next,
    });
  }
  await writeJson(join(out, 'report.json'), {
    root,
    summary,
    usage: run.usage,
    skipped,
    files: results,
  });
  await writeJson(join(out, 'documents.json'), documents);
  io.stdout(
    `Ingested ${summary.files} files (${summary.stored} stored): ${summary.read} read, ${summary.partial} partial, ` +
      `${summary['needs-model']} need a model, ${summary['unknown-type']} unknown type, ${summary.unreadable} unreadable, ${summary.rejected} rejected.\n` +
      `Model calls: ${run.usage.modelCalls}. Report: ${join(out, 'report.json')}\n`
  );
  for (const entry of skipped) io.stderr(`Skipped ${entry}\n`);
  return summary.rejected > 0 ? 3 : 0;
}

export async function runResearch(
  argv: readonly string[],
  io: CliIo
): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (
      !command ||
      command === '--help' ||
      command === '-h' ||
      command === 'help'
    ) {
      io.stdout(researchHelp);
      return 0;
    }
    if (command === 'generate') return await runGenerate(rest, io);
    if (command === 'ingest') return await runIngest(rest, io);
    if (command === 'bench') return await runBenchCommand(rest, io, parseArgs);
    if (command === 'export')
      return await runExportCommand(rest, io, parseArgs);
    if (command === 'up') return await runUpCommand(rest, io, parseArgs);
    if (command === 'node') return await runNodeCommand(rest, io, parseArgs);
    io.stderr(`Unknown research command: ${command}\n\n${researchHelp}`);
    return 2;
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
