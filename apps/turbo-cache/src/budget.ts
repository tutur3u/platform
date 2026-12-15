import type { BudgetLimits } from './config';

// R2 counters cover artifact operations only. DO requests/storage are separate.

export type OperationClass = 'class-a' | 'class-b';

export interface AdmissionRequest {
  operation: OperationClass;
  count: number;
  bytes: number;
}

export interface BudgetFence {
  tripped: boolean;
  reason?: string;
  at?: string;
}

export interface BudgetState {
  day: string;
  month: string;
  dailyClassA: number;
  dailyClassB: number;
  dailyWriteBytes: number;
  monthlyClassA: number;
  fence: BudgetFence;
}

export type DenyReason =
  | 'fenced'
  | 'daily-class-a'
  | 'daily-class-b'
  | 'daily-write-bytes'
  | 'monthly-class-a';

export interface AdmissionResult {
  allowed: boolean;
  reason?: DenyReason;
  state: BudgetState;
}

const MAX_COUNT = 200;

function utcDay(now: Date) {
  return now.toISOString().slice(0, 10);
}

export function emptyState(now: Date): BudgetState {
  return {
    day: utcDay(now),
    month: utcDay(now).slice(0, 7),
    dailyClassA: 0,
    dailyClassB: 0,
    dailyWriteBytes: 0,
    monthlyClassA: 0,
    fence: { tripped: false },
  };
}

export function rollState(state: BudgetState, now: Date): BudgetState {
  if (!isBudgetState(state, now)) throw new Error('invalid_budget');
  const day = utcDay(now);
  const month = day.slice(0, 7);
  if (state.day === day) return state;
  return {
    ...state,
    day,
    month,
    dailyClassA: 0,
    dailyClassB: 0,
    dailyWriteBytes: 0,
    // The monthly counter resets with the month; the fence never resets
    // implicitly.
    monthlyClassA: state.month === month ? state.monthlyClassA : 0,
  };
}

export function isAdmissionRequest(value: unknown): value is AdmissionRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Record<string, unknown>;
  return (
    (request.operation === 'class-a' || request.operation === 'class-b') &&
    Number.isSafeInteger(request.count) &&
    (request.count as number) >= 1 &&
    (request.count as number) <= MAX_COUNT &&
    Number.isSafeInteger(request.bytes) &&
    (request.bytes as number) >= 0
  );
}

export function admit(
  previous: BudgetState,
  request: AdmissionRequest,
  limits: BudgetLimits,
  now: Date
): AdmissionResult {
  const state = rollState(previous, now);
  if (state.fence.tripped) return { allowed: false, reason: 'fenced', state };

  const classA = request.operation === 'class-a' ? request.count : 0;
  const classB = request.operation === 'class-b' ? request.count : 0;
  const writeBytes = request.bytes;
  if (
    state.monthlyClassA >= limits.monthlyClassAFence ||
    state.monthlyClassA + classA > limits.monthlyClassAFence
  )
    return { allowed: false, reason: 'monthly-class-a', state };
  if (state.dailyClassA + classA > limits.dailyClassA)
    return { allowed: false, reason: 'daily-class-a', state };
  if (state.dailyClassB + classB > limits.dailyClassB)
    return { allowed: false, reason: 'daily-class-b', state };
  if (state.dailyWriteBytes + writeBytes > limits.dailyWriteBytes)
    return { allowed: false, reason: 'daily-write-bytes', state };
  const next = {
    ...state,
    dailyClassA: state.dailyClassA + classA,
    dailyClassB: state.dailyClassB + classB,
    dailyWriteBytes: state.dailyWriteBytes + writeBytes,
    monthlyClassA: state.monthlyClassA + classA,
  };
  return {
    allowed: true,
    state:
      next.monthlyClassA === limits.monthlyClassAFence
        ? trip(next, 'monthly-class-a', now)
        : next,
  };
}

export function trip(state: BudgetState, reason: string, now: Date) {
  return {
    ...state,
    fence: { tripped: true, reason, at: now.toISOString() },
  };
}

function validInstant(iso: string) {
  const stamp = Date.parse(iso);
  return Number.isFinite(stamp) && new Date(stamp).toISOString() === iso;
}

export function isBudgetState(value: unknown, now: Date): value is BudgetState {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 7
  )
    return false;
  const {
    day,
    month,
    dailyClassA,
    dailyClassB,
    dailyWriteBytes,
    monthlyClassA,
    fence,
  } = value as BudgetState;
  if (
    typeof day !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !validInstant(day + 'T00:00:00.000Z') ||
    day > utcDay(now) ||
    month !== day.slice(0, 7)
  )
    return false;
  for (const counter of [
    dailyClassA,
    dailyClassB,
    dailyWriteBytes,
    monthlyClassA,
  ]) {
    if (!Number.isSafeInteger(counter) || counter < 0) return false;
  }
  if (
    dailyClassA > monthlyClassA ||
    !fence ||
    typeof fence !== 'object' ||
    Array.isArray(fence)
  )
    return false;
  if (fence.tripped === false) return Object.keys(fence).length === 1;
  return (
    fence.tripped === true &&
    Object.keys(fence).length === 3 &&
    typeof fence.reason === 'string' &&
    fence.reason.length <= 256 &&
    !!fence.reason.trim() &&
    typeof fence.at === 'string' &&
    fence.at.length === 24 &&
    validInstant(fence.at) &&
    fence.at.slice(0, 10) <= day &&
    fence.at <= now.toISOString()
  );
}
