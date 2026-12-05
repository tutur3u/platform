const BOARD_READ_BUDGET_MS = 6_000;

export async function withBoardReadBudget<T>(
  run: (signal: AbortSignal) => Promise<T>,
  requestSignal?: AbortSignal,
  budgetMs = BOARD_READ_BUDGET_MS
): Promise<T> {
  const budget = new AbortController();
  const timer = setTimeout(() => {
    budget.abort(
      new DOMException('Task board read deadline elapsed', 'TimeoutError')
    );
  }, budgetMs);
  const signal = requestSignal
    ? AbortSignal.any([requestSignal, budget.signal])
    : budget.signal;
  try {
    signal.throwIfAborted();
    return await run(signal);
  } finally {
    clearTimeout(timer);
    budget.abort();
  }
}

export async function readWithinBoardBudget<T>(
  signal: AbortSignal,
  read: () => PromiseLike<T>
): Promise<T> {
  signal.throwIfAborted();
  let abort: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([read(), cancelled]);
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
  }
}

export function withBoardReadSignal(
  fetchImpl: typeof globalThis.fetch,
  signal: AbortSignal
): typeof globalThis.fetch {
  return (input, init) => {
    const upstreamSignal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    return fetchImpl.call(globalThis, input, {
      ...init,
      signal: upstreamSignal
        ? AbortSignal.any([signal, upstreamSignal])
        : signal,
    });
  };
}
