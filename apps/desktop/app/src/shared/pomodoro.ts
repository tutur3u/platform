/** Pure transitions. Only the main process supplies dates and run identifiers. */
export const minute = 60_000;
export const standard = { focus: 25, short: 5, long: 15, cycles: 4 };
export type Durations = typeof standard;
export type Phase = 'focus' | 'short' | 'long';
export type Plan = { settings: Durations; phase: Phase; completed: number };
export type Run = {
  id: string;
  linked: boolean;
  /** Null between pause and resume. */
  since: number | null;
  used: number;
  /** Wall time at the start of each active minute, excluding pauses. */
  starts: number[];
  /** A pause can put the end of a minute far beyond its start. */
  ends: number[];
};
export type Pomodoro = Plan & { run: Run | null };
export const initial = (settings = standard): Pomodoro => ({
  settings: { ...settings },
  phase: 'focus',
  completed: 0,
  run: null,
});

export function validSettings(value: unknown): value is Durations {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 4
  )
    return false;
  const settings = value as Durations;
  return (['focus', 'short', 'long', 'cycles'] as const).every((field) => {
    const n = settings[field];
    return (
      Number.isInteger(n) && n >= 1 && n <= (field === 'cycles' ? 12 : 120)
    );
  });
}
export function validTime(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 253402300799999
  );
}
export function validPlan(value: Pomodoro): boolean {
  if (
    !value ||
    !validSettings(value.settings) ||
    !['focus', 'short', 'long'].includes(value.phase) ||
    !Number.isInteger(value.completed) ||
    value.completed < 0 ||
    value.completed >= value.settings.cycles ||
    (value.phase === 'long' && value.completed !== 0)
  )
    return false;
  const r = value.run;
  return (
    r === null ||
    (!!r &&
      typeof r.id === 'string' &&
      /^[a-f0-9-]{36}$/.test(r.id) &&
      typeof r.linked === 'boolean' &&
      (r.since === null || validTime(r.since)) &&
      Number.isSafeInteger(r.used) &&
      r.used >= 0 &&
      r.used < lengthOf(value) &&
      Array.isArray(r.starts) &&
      r.starts.length === Math.ceil(r.used / minute) &&
      r.starts.every(validTime) &&
      Array.isArray(r.ends) &&
      r.ends.length === Math.floor(r.used / minute) &&
      r.ends.every(validTime))
  );
}

export const lengthOf = (plan: Plan) => plan.settings[plan.phase] * minute;
export function remaining(plan: Pomodoro, now: number) {
  const run = plan.run;
  if (!run) return lengthOf(plan);
  const elapsed = run.since === null ? 0 : Math.max(0, now - run.since);
  return Math.max(0, lengthOf(plan) - run.used - elapsed);
}
export function begin(
  plan: Pomodoro,
  now: number,
  id: string,
  linked: boolean,
  settings: Durations
) {
  if (plan.run || !validSettings(settings) || !validTime(now))
    throw new Error('Invalid start');
  const current =
    plan.phase === 'focus' && !plan.completed ? initial(settings) : plan;
  return {
    ...current,
    run: { id, since: now, linked, used: 0, starts: [], ends: [] },
  } satisfies Pomodoro;
}
function capture(plan: Pomodoro, now: number): Run {
  const run = plan.run;
  if (!run || run.since === null) throw new Error('Not running');
  const used = lengthOf(plan) - remaining(plan, now);
  const starts = [...run.starts];
  while (starts.length * minute < used)
    starts.push(run.since + starts.length * minute - run.used);
  const ends = [...run.ends];
  while ((ends.length + 1) * minute <= used)
    ends.push(run.since + (ends.length + 1) * minute - run.used);
  return { ...run, since: null, used, starts, ends };
}
export function pause(plan: Pomodoro, now: number): Pomodoro {
  if (!remaining(plan, now)) throw new Error('Already finished');
  return { ...plan, run: capture(plan, now) };
}
export function resume(plan: Pomodoro, now: number): Pomodoro {
  if (plan.run?.since !== null || !validTime(now))
    throw new Error('Not paused');
  return { ...plan, run: { ...plan.run, since: now } };
}
function following(plan: Pomodoro, finished: boolean): Pomodoro {
  const { completed, settings } = plan;
  if (plan.phase !== 'focus')
    return { settings, phase: 'focus', completed, run: null };
  if (!finished) return { ...plan, phase: 'short', run: null };
  if (completed + 1 === settings.cycles)
    return { ...initial(settings), phase: 'long' };
  return { settings, phase: 'short', completed: completed + 1, run: null };
}
export function skip(plan: Pomodoro) {
  return following(plan, false);
}
/** No catch-up loop. The next phase always waits for another click. */
export function finish(plan: Pomodoro, now: number) {
  const since = plan.run?.since;
  if (since == null || remaining(plan, now) > 0) return null;
  const ended = since + lengthOf(plan) - (plan.run?.used ?? 0);
  return {
    next: following(plan, true),
    credit: plan.phase === 'focus' ? { ...capture(plan, now), ended } : null,
  };
}
