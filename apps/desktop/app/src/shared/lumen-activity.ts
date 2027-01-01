/** Only fixed names and bounded measurements. Never copy text, arguments or results. */
const stages = [
  'thinking',
  'search',
  'history',
  'context',
  'links',
  'recall',
  'profile',
  'memories',
  'chats',
  'outline',
  'answer',
  'citations',
  'complete',
] as const;
const tools = ['search', 'open', 'linked', 'history'] as const;
type Name = (typeof stages)[number];
type Measurement = {
  kind: Name;
  tool?: (typeof tools)[number];
  elapsedMs?: number;
  durationMs?: number;
  count?: number;
};
export type Stage = Name | Measurement;
export const stageName = (stage: Stage) =>
  typeof stage === 'string' ? stage : stage.kind;

const atOf = (stage?: Stage) =>
  typeof stage === 'object' ? stage.elapsedMs : undefined;

/**
 * The steps, each with the time it took itself, and all of it together. Lumen
 * reports when a step begins, so a step ends where the next one begins.
 */
export function stepsOf(all: readonly Stage[]) {
  const steps: { stage: Stage; ms?: number }[] = [];
  let thought = 0;
  for (const [index, stage] of all.entries()) {
    const name = stageName(stage);
    if (name === 'citations' || name === 'complete') continue;
    if (typeof stage === 'object' && stage.durationMs !== undefined) {
      if (name === 'thinking' && stage.elapsedMs === undefined)
        thought += stage.durationMs;
      steps.push({ stage, ms: stage.durationMs });
      continue;
    }
    const from = atOf(stage);
    const to = all
      .slice(index + 1)
      .map(atOf)
      .find((at) => at !== undefined);
    // A model thinks while it answers. That time is named once.
    const less = name === 'answer' ? thought : 0;
    steps.push({
      stage,
      ...(from !== undefined &&
        to !== undefined && { ms: Math.max(0, to - from - less) }),
    });
  }
  const end = all.at(-1);
  return {
    steps,
    total: end && stageName(end) === 'complete' ? atOf(end) : undefined,
  };
}

/**
 * What an answer rests on besides the words of the chat, or nothing. Records
 * count only once the answer names one of them. The others are what Lumen says
 * it gave to the model.
 */
export type Used = 'records' | 'chats' | 'memories' | 'plan';
export function usedFor(stages: readonly Stage[]): Used | undefined {
  const has = (...names: Name[]) =>
    stages.some(
      (stage) =>
        names.includes(stageName(stage)) &&
        (typeof stage === 'string' || stage.count !== 0)
    );
  if (
    stages.some(
      (stage) =>
        typeof stage === 'object' && stage.kind === 'citations' && stage.count
    )
  )
    return 'records';
  if (has('chats')) return 'chats';
  if (has('memories', 'recall')) return 'memories';
  return has('outline') ? 'plan' : undefined;
}

const bounded = (value: unknown, limit: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= limit;

export function stageOf(step: unknown): Stage | undefined {
  if (!step || typeof step !== 'object' || !('kind' in step)) return;
  const kind = stages.find((stage) => stage === step.kind);
  if (!kind) return;
  const result: Measurement = { kind };
  if ('elapsedMs' in step && bounded(step.elapsedMs, 86_400_000))
    result.elapsedMs = step.elapsedMs;
  if ('count' in step && bounded(step.count, 1_000_000))
    result.count = step.count;
  if (kind === 'search' && 'lookup' in step) {
    const lookup = step.lookup;
    if (lookup && typeof lookup === 'object' && 'kind' in lookup) {
      const tool = tools.find((name) => name === lookup.kind);
      if (tool) result.tool = tool;
    }
  }
  return Object.keys(result).length === 1 ? kind : result;
}

export function activityOf(value: unknown): Stage[] {
  if (!value || typeof value !== 'object') return [];
  const result: Stage[] = [];
  if ('steps' in value && Array.isArray(value.steps)) {
    for (const step of value.steps.slice(-32)) {
      const stage = stageOf(step);
      if (stage) result.push(stage);
    }
  }
  const thinking = 'thinking' in value && value.thinking;
  if (thinking && typeof thinking === 'object') {
    const at = result.findIndex((stage) => stageName(stage) === 'thinking');
    const durationMs =
      'ms' in thinking && bounded(thinking.ms, 86_400_000)
        ? thinking.ms
        : undefined;
    if (at >= 0) {
      const previous = result[at];
      if (durationMs !== undefined)
        result[at] = {
          ...(typeof previous === 'object' ? previous : {}),
          kind: 'thinking',
          durationMs,
        };
    } else {
      const answer = result.findIndex((stage) => stageName(stage) === 'answer');
      const stage: Stage =
        durationMs === undefined
          ? 'thinking'
          : { kind: 'thinking', durationMs };
      result.splice(answer < 0 ? result.length : answer, 0, stage);
    }
  }
  return result.slice(-32);
}
