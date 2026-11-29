import { expect, it } from 'vitest';
import {
  beginProviderAttempt,
  completeProviderAttempt,
  createProviderOperation,
  stopProviderOperation,
} from '../hosting/provider-operation.ts';

const ready = Object.freeze({
  id: 'fixture-operation',
  deadline: 100,
  attempts: 0,
  state: 'ready',
} as const);

it.each([
  ['', 100],
  ['  ', 100],
  ['operation', NaN],
  ['operation', Infinity],
  ['operation', -Infinity],
] as const)('rejects unusable operation metadata (%#)', (id, deadline) => {
  expect(createProviderOperation(id, deadline)).toBeNull();
});

it.each([NaN, Infinity, -Infinity, 100, 101])(
  'blocks dispatch at an invalid or expired clock (%s)',
  (now) => {
    expect(beginProviderAttempt(ready, now)).toBeNull();
  }
);

it.each([NaN, Infinity, -1, 0.25, 3])(
  'blocks dispatch from an exhausted or invalid persisted attempt count (%s)',
  (attempts) => {
    expect(beginProviderAttempt({ ...ready, attempts }, 99)).toBeNull();
  }
);

it('does not dispatch from a malformed persisted deadline', () => {
  expect(beginProviderAttempt({ ...ready, deadline: NaN }, 1)).toBeNull();
});

it.each(['succeeded', 'failed', 'unknown'] as const)(
  'keeps %s terminal across restart and late results',
  (outcome) => {
    expect(createProviderOperation(ready.id, ready.deadline)).toEqual(ready);
    const running = beginProviderAttempt(ready, 99);
    if (!running) throw new Error('Expected a running attempt');
    expect(running).toEqual({ ...ready, attempts: 1, state: 'running' });
    expect(ready.attempts).toBe(0);
    const receipt = { operationId: ready.id, attempt: 1, outcome };
    const terminal = completeProviderAttempt(Object.freeze(running), receipt);
    if (!terminal) throw new Error('Expected a terminal attempt');
    expect(terminal.state).toBe(outcome);
    expect(running.state).toBe('running');
    expect(beginProviderAttempt({ ...terminal }, 99)).toBeNull();
    expect(completeProviderAttempt({ ...terminal }, receipt)).toBeNull();
    expect(stopProviderOperation(terminal)).toBe(terminal);
  }
);

it('discards malformed and stale receipts and honors the durable stop fence', () => {
  const first = beginProviderAttempt(ready, 1);
  if (!first) throw new Error('Expected the first attempt');
  const receipt = {
    operationId: ready.id,
    attempt: 1,
    outcome: 'retryable-no-effect',
  } as const;
  expect(
    completeProviderAttempt(first, {
      ...receipt,
      outcome: 'unexpected' as never,
    })
  ).toBeNull();
  expect(
    completeProviderAttempt(
      { ...first, attempts: 0 },
      { ...receipt, attempt: 0 }
    )
  ).toBeNull();
  const retry = completeProviderAttempt(first, receipt);
  if (!retry) throw new Error('Expected a retryable attempt');
  const second = beginProviderAttempt(retry, 2);
  if (!second) throw new Error('Expected the second attempt');
  expect(completeProviderAttempt(second, receipt)).toBeNull();
  const stopped = stopProviderOperation(second);
  expect(stopped.state).toBe('stopped');
  expect(
    completeProviderAttempt(stopped, { ...receipt, attempt: 2 })
  ).toBeNull();
  expect(beginProviderAttempt(stopped, 3)).toBeNull();
  expect(stopProviderOperation(stopped)).toBe(stopped);
});

it('exhausts the retry budget even when every provider receipt confirms no effect', () => {
  let operation = beginProviderAttempt(ready, 1);
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (!operation) throw new Error('Expected a running attempt');
    const settled = completeProviderAttempt(operation, {
      operationId: ready.id,
      attempt,
      outcome: 'retryable-no-effect',
    });
    expect(settled?.attempts).toBe(attempt);
    expect(settled?.state).toBe(attempt === 3 ? 'failed' : 'ready');
    operation = settled && beginProviderAttempt(settled, 1);
  }
  expect(operation).toBeNull();
});
