import { sha256, type DatasetSplit } from '@tuturuuu/research-core';
import { NameFactory } from './names';
import {
  buildComplianceCase,
  type CaseGraph,
} from './packs/compliance-finance';
import { createRandom, type Random } from './random';
import { caseRenderers } from './render/documents';
import { focusMatches, parseFocus, type GenerateFocus } from './focus';
import { assignSplits, heldOutCommitment } from './splits';
import {
  generatorVersion,
  type GroundTruth,
  type TruthCase,
  type TruthDocument,
  type TruthImageText,
  type TruthMention,
} from './truth';

export interface ScenarioPack {
  id: string;
  title: string;
  buildCase(caseId: string, random: Random, names: NameFactory): CaseGraph;
}

export const scenarioPacks: Readonly<Record<string, ScenarioPack>> = {
  'compliance-finance': {
    id: 'compliance-finance',
    title: 'Regulated domain (compliance and finance)',
    buildCase: buildComplianceCase,
  },
};

export const defaultScenario = 'compliance-finance';
export const generatorLimits = {
  maxSize: 5_000,
  maxSeedLength: 128,
  /** Upper bound on cases rendered per requested file in a focused run. */
  focusCasesPerFile: 25,
} as const;

export interface GenerateOptions {
  scenario?: string;
  /** Number of top-level files. */
  size: number;
  seed?: string;
  /** Private tokens no generated name may contain. */
  denylist?: readonly string[];
  /** Keep only files that match every listed facet (targeted examples for a weak spot). */
  focus?: GenerateFocus;
}

export interface GeneratedFile {
  path: string;
  mediaType: string;
  bytes: Uint8Array;
  split: DatasetSplit;
  caseId: string;
}

export interface DatasetManifest {
  version: string;
  scenario: string;
  seed: string;
  size: number;
  files: {
    path: string;
    mediaType: string;
    split: DatasetSplit;
    sha256: string;
    byteSize: number;
  }[];
  splitCounts: Record<DatasetSplit, number>;
  heldOutCommitment: string;
  focus?: GenerateFocus;
}

export interface GeneratedDataset {
  files: GeneratedFile[];
  truth: GroundTruth;
  manifest: DatasetManifest;
}

export function resolveScenario(id: string = defaultScenario): ScenarioPack {
  const normalized = id === 'compliance-and-finance' ? defaultScenario : id;
  const pack = Object.hasOwn(scenarioPacks, normalized)
    ? scenarioPacks[normalized]
    : undefined;
  if (!pack)
    throw new RangeError(
      `Unknown scenario pack: ${id}. Available: ${Object.keys(scenarioPacks).join(', ')}`
    );
  return pack;
}

/**
 * Generates the ground-truth graph first, then renders each case into messy
 * files. Output is a pure function of (generator version, scenario, seed, size).
 */
export async function generateDataset(
  options: GenerateOptions
): Promise<GeneratedDataset> {
  const pack = resolveScenario(options.scenario);
  const seed = options.seed ?? '1';
  if (
    !Number.isSafeInteger(options.size) ||
    options.size < 1 ||
    options.size > generatorLimits.maxSize
  ) {
    throw new RangeError(
      `Size must be an integer between 1 and ${generatorLimits.maxSize}`
    );
  }
  if (seed.length === 0 || seed.length > generatorLimits.maxSeedLength)
    throw new RangeError('Invalid seed');
  const focus = options.focus ? parseFocus(options.focus) : undefined;
  const root = createRandom(`${generatorVersion}|${pack.id}|${seed}`);
  const names = new NameFactory(root.fork('names'), options.denylist);
  // A focused run renders more cases and keeps only matching files. Split
  // assignment is block-based, so case N keeps its split for any case count.
  const caseCount = focus
    ? options.size * generatorLimits.focusCasesPerFile
    : Math.ceil(options.size / caseRenderers.length);
  const splits = assignSplits(root.fork('splits'), caseCount);

  const truth: GroundTruth = {
    version: generatorVersion,
    scenario: pack.id,
    seed,
    size: options.size,
    cases: [],
    entities: [],
    facts: [],
    edges: [],
    documents: [],
    mentions: [],
    images: [],
  };
  const files: GeneratedFile[] = [];

  for (
    let index = 0;
    index < caseCount && files.length < options.size;
    index++
  ) {
    const caseId = `c${String(index + 1).padStart(4, '0')}`;
    const split = splits[index] as DatasetSplit;
    const caseRandom = root.fork(`case-${caseId}`);
    const graph = pack.buildCase(caseId, caseRandom.fork('graph'), names);
    const truthCase: TruthCase = { id: caseId, split };
    const entities = new Map(
      graph.entities.map((entity) => [entity.id, entity])
    );
    const factKinds = new Map(graph.facts.map((fact) => [fact.id, fact.kind]));
    let kept = 0;

    for (const [slot, render] of caseRenderers.entries()) {
      if (files.length >= options.size) break;
      const rendered = render({
        caseId,
        random: caseRandom.fork(`slot-${slot}`),
        facts: graph.facts,
        entities,
      });
      if (focus && !focusMatches(focus, rendered, factKinds)) continue;
      if (kept++ === 0) {
        truth.cases.push(truthCase);
        truth.entities.push(...graph.entities);
        truth.facts.push(...graph.facts);
        truth.edges.push(...graph.edges);
      }
      const path = `files/${caseId}-${rendered.name}`;
      const document: TruthDocument = {
        path,
        mediaType: rendered.mediaType,
        format: rendered.format,
        caseId,
        split,
        sha256: await sha256(rendered.bytes),
        byteSize: rendered.bytes.byteLength,
        noise: rendered.noise,
      };
      files.push({
        path,
        mediaType: rendered.mediaType,
        bytes: rendered.bytes,
        split,
        caseId,
      });
      truth.documents.push(document);
      for (const member of rendered.members) {
        truth.documents.push({
          path: `${path}!/${member.name}`,
          mediaType: member.mediaType,
          format: 'member',
          caseId,
          split,
          sha256: await sha256(member.bytes),
          byteSize: member.bytes.byteLength,
          parentPath: path,
          noise: [],
        });
      }
      const memberPath = (member: string) =>
        member ? `${path}!/${member}` : path;
      for (const mention of rendered.mentions) {
        const entry: TruthMention = {
          factId: mention.factId,
          documentPath: memberPath(mention.member),
          page: mention.page,
          channel: mention.channel,
          language: mention.language,
          evidence: mention.evidence,
        };
        truth.mentions.push(entry);
      }
      for (const image of rendered.images) {
        const entry: TruthImageText = {
          sha256: await sha256(image.bytes),
          documentPath: memberPath(image.member),
          page: image.page,
          rotation: image.rotation,
          lines: image.lines,
        };
        truth.images.push(entry);
      }
    }
  }

  const splitCounts: Record<DatasetSplit, number> = {
    train: 0,
    dev: 0,
    'held-out': 0,
  };
  for (const file of files) splitCounts[file.split]++;
  const manifest: DatasetManifest = {
    version: generatorVersion,
    scenario: pack.id,
    seed,
    size: options.size,
    files: truth.documents
      .filter((document) => !document.parentPath)
      .map(({ path, mediaType, split, sha256: hash, byteSize }) => ({
        path,
        mediaType,
        split,
        sha256: hash,
        byteSize,
      })),
    splitCounts,
    heldOutCommitment: await heldOutCommitment(truth),
    ...(focus ? { focus } : {}),
  };
  if (focus && files.length < options.size)
    throw new RangeError(
      `Only ${files.length} of ${options.size} files match the focus within ${caseCount} cases`
    );
  return { files, truth, manifest };
}
