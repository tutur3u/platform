/** Only fixed names and bounded measurements. Never copy text, arguments or results. */
const stages = [
  'thinking',
  'search',
  'history',
  'context',
  'links',
  'recall',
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
