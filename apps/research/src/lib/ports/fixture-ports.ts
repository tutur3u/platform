/**
 * In-memory fixture adapters for every Research screen port. They answer
 * from deterministic synthetic data, keep answers in this browser tab only,
 * and have no server write path: nothing here calls a server function, the
 * network, a store, a queue or a model.
 */
import type { ReviewDecision } from '@tuturuuu/research-core';
import { groupAllowlistByHost } from '@tuturuuu/research-core';
import {
  batchStatus,
  type FixtureBatch,
  fixtureBatch,
  samplePackFiles,
} from './fixture-ingest';
import {
  FIXTURE_ANSWERS,
  fixtureSuggestions,
  matchFixtureAnswer,
  renderFixtureAnswer,
} from './fixture-explore';
import { fixtureFacts, fixtureIdeas } from './fixture-review';
import type { ResearchPorts, ReviewLane, ReviewQueueItem } from './types';

/** The one project the fixtures describe. */
export const FIXTURE_PROJECT_ID = 'lumen';
export const FIXTURE_MAX_FILES = 200;
/** Older batches are forgotten past this many, so memory stays bounded. */
const MAX_BATCHES = 20;

export class FixtureProjectNotFound extends Error {
  constructor() {
    super('Research project not found');
  }
}

const targetKey = ({ kind, id }: ReviewQueueItem['target']) => `${kind}:${id}`;

export function createFixturePorts({
  now = () => Date.now(),
}: { now?: () => number } = {}): ResearchPorts {
  const lanes: Record<ReviewLane, ReviewQueueItem[]> = {
    facts: fixtureFacts(),
    ideas: fixtureIdeas(),
  };
  const answers = new Map<string, ReviewDecision>();
  const saved = new Set<string>();
  const batches = new Map<string, FixtureBatch>();
  let nextBatch = 0;

  // The owner workspace is never a parameter: a project id is the only scope,
  // and an unknown project answers like a missing one.
  const project = (projectId: string) => {
    if (projectId !== FIXTURE_PROJECT_ID) throw new FixtureProjectNotFound();
  };
  const confirmed = (edgeId: string) =>
    answers.get(targetKey({ kind: 'edge', id: edgeId }))?.status === 'correct';
  const addBatch = (batch: FixtureBatch) => {
    batches.set(batch.batchId, batch);
    for (const id of batches.keys()) {
      if (batches.size <= MAX_BATCHES) break;
      batches.delete(id);
    }
    return { batchId: batch.batchId };
  };

  return {
    source: 'fixture',
    policy: {
      boundary: async ({ projectId }) => {
        project(projectId);
        const host = {
          id: 'deepinfra',
          displayName: 'DeepInfra',
          kind: 'gateway-routed-third-party' as const,
        };
        return {
          dataBoundary: 'cloudflare-test',
          hosts: groupAllowlistByHost({
            projectId,
            dataBoundary: 'cloudflare-test',
            embedAllowedApps: [],
            allowedModels: [
              { modelId: 'meta-llama/Llama-4-Scout-17B-16E-Instruct', host },
              { modelId: 'openai/whisper-large-v3', host },
              { modelId: 'BAAI/bge-m3', host },
            ],
          }),
        };
      },
    },
    reviewQueue: {
      load: async ({ projectId, lane }) => {
        project(projectId);
        const all = lanes[lane];
        const items = all.filter(
          (item) => !answers.has(targetKey(item.target))
        );
        return {
          lane,
          items: items.map((item) => structuredClone(item)),
          answered: all.length - items.length,
          total: all.length,
        };
      },
      counts: async ({ projectId }) => {
        project(projectId);
        const waiting = (lane: ReviewLane) =>
          lanes[lane].filter((item) => !answers.has(targetKey(item.target)))
            .length;
        return { facts: waiting('facts'), ideas: waiting('ideas') };
      },
    },
    reviewAnswers: {
      submit: async ({ projectId, target, decision }) => {
        project(projectId);
        if (decision.status === 'corrected' && !decision.correctedValue.trim())
          throw new Error('A correction needs a value');
        answers.set(targetKey(target), structuredClone(decision));
        return { accepted: true };
      },
    },
    ingest: {
      maxFilesPerBatch: FIXTURE_MAX_FILES,
      start: async ({ projectId, files }) => {
        project(projectId);
        if (files.length === 0 || files.length > FIXTURE_MAX_FILES)
          throw new RangeError('Batch size out of range');
        nextBatch += 1;
        return addBatch(
          fixtureBatch(`upload-${nextBatch}`, 'upload', now(), files)
        );
      },
      generateSample: async ({ projectId, size }) => {
        project(projectId);
        nextBatch += 1;
        return addBatch(
          fixtureBatch(
            `sample-${nextBatch}`,
            'sample',
            now(),
            samplePackFiles(size)
          )
        );
      },
      status: async ({ projectId, batchId }) => {
        project(projectId);
        const batch = batches.get(batchId);
        if (!batch) throw new FixtureProjectNotFound();
        return batchStatus(batch, now());
      },
    },
    explore: {
      suggestions: async ({ projectId, locale }) => {
        project(projectId);
        return fixtureSuggestions(locale);
      },
      ask: async ({ projectId, question, locale }) => {
        project(projectId);
        const answer = matchFixtureAnswer(question);
        return answer
          ? renderFixtureAnswer(answer, locale, confirmed, saved.has(answer.id))
          : null;
      },
      save: async ({ projectId, answerId }) => {
        project(projectId);
        if (!FIXTURE_ANSWERS.some((answer) => answer.id === answerId))
          throw new FixtureProjectNotFound();
        saved.add(answerId);
        return { saved: true };
      },
    },
  };
}
