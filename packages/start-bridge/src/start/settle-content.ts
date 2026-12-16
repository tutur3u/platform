/**
 * Waits for the server content of a client navigation to be renderable
 * without suspending.
 *
 * Every navigation renders the next RSC tree, layouts included, in one
 * synchronous update. Start awaits the tree's lazy elements only outside
 * Suspense boundaries, so a layout wrapped in its own boundary (or a page
 * inside one) still holds pending client chunks and streamed rows. Rendering
 * them suspends a boundary that is already on screen, and React replaces the
 * mounted layout with its fallback. Settling every unsettled lazy element
 * first keeps the current page mounted until the next one can commit.
 */

const REACT_LAZY = Symbol.for('react.lazy');
// Symbols of the renderable proxy from `@tanstack/react-start-rsc`.
const RSC_GET_TREE = Symbol.for('tanstack.rsc.getTree');
// Module preloads come with a decode that starts during render. (CSS hrefs
// are also collected by the eager decode, so they do not tell the two apart.)
const RSC_JS_PRELOADS = Symbol.for('tanstack.rsc.jsPreloads');

// Flight and React bookkeeping that never holds rendered content.
const SKIPPED_KEYS = new Set([
  '_owner',
  '_store',
  '_response',
  '_debugInfo',
  '_debugStack',
  '_debugTask',
]);

/** Upper bound on visited objects per walk; content data can be large. */
const VISIT_LIMIT = 50_000;
/** After this the navigation commits and new boundaries show their fallbacks. */
export const SETTLE_TIMEOUT_MS = 3000;

type Chunk = PromiseLike<unknown> & { status?: unknown };

function size(value: unknown) {
  if (value instanceof Set) return value.size;
  return Array.isArray(value) ? value.length : 0;
}

/**
 * Flight chunks that would suspend or initialize during render: pending and
 * blocked rows, and rows received but not parsed yet (`resolved_model`,
 * `resolved_module`). Awaiting one parses it, exposing nested chunks.
 */
function isUnsettled(payload: unknown): payload is Chunk {
  if (typeof payload !== 'object' || payload === null) return false;
  const { status } = payload as { status?: unknown };
  return (
    typeof status === 'string' &&
    status !== 'fulfilled' &&
    status !== 'rejected' &&
    typeof (payload as Chunk).then === 'function'
  );
}

function read(node: Record<string | symbol, unknown>, key: string | symbol) {
  try {
    return node[key];
  } catch {
    return undefined;
  }
}

/** Unsettled lazy payloads anywhere in a tree, Suspense boundaries included. */
export function pendingLazyChunks(tree: unknown): Chunk[] {
  const pending: Chunk[] = [];
  const seen = new Set<object>();
  const stack: unknown[] = [tree];
  while (stack.length > 0 && seen.size < VISIT_LIMIT) {
    const value = stack.pop();
    if (typeof value !== 'object' || value === null || seen.has(value))
      continue;
    seen.add(value);
    const node = value as Record<string | symbol, unknown>;
    if (read(node, '$$typeof') === REACT_LAZY) {
      const payload = read(node, '_payload');
      if (isUnsettled(payload)) pending.push(payload);
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) {
        const item = value[index];
        if (typeof item === 'object' && item !== null) stack.push(item);
      }
      continue;
    }
    let keys: string[];
    try {
      keys = Object.keys(value);
    } catch {
      continue;
    }
    for (const key of keys) {
      if (SKIPPED_KEYS.has(key)) continue;
      const item = read(node, key);
      if (typeof item === 'object' && item !== null) stack.push(item);
    }
  }
  return pending;
}

/**
 * Resolves once the content's decoded tree has no unsettled lazy elements,
 * after `timeoutMs`, or when `signal` aborts. Content that is not a decoded
 * RSC renderable, or whose decode only starts during render, resolves at
 * once. Never rejects: render surfaces any chunk error.
 */
export async function settleServerContent(
  content: unknown,
  {
    signal,
    timeoutMs = SETTLE_TIMEOUT_MS,
  }: {
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<void> {
  if (typeof window === 'undefined' || signal?.aborted) return;
  if (
    (typeof content !== 'object' && typeof content !== 'function') ||
    content === null
  )
    return;
  const source = content as Record<symbol, unknown>;
  if (size(read(source, RSC_JS_PRELOADS)) > 0) return;
  const getTree = read(source, RSC_GET_TREE);
  if (typeof getTree !== 'function') return;

  const deadline = Date.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
    onAbort = () => resolve(false);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const awaited = new Set<Chunk>();
  try {
    while (Date.now() < deadline && !signal?.aborted) {
      let pending: Chunk[];
      try {
        pending = pendingLazyChunks(getTree());
      } catch {
        return;
      }
      // A chunk still unsettled after it was awaited will not settle here.
      const fresh = pending.filter((chunk) => !awaited.has(chunk));
      if (fresh.length === 0) return;
      for (const chunk of fresh) awaited.add(chunk);
      const settled = await Promise.race([
        Promise.all(
          fresh.map((chunk) =>
            Promise.resolve()
              .then(() => chunk)
              .then(
                () => undefined,
                () => undefined
              )
          )
        ).then(() => true as const),
        stopped,
      ]);
      if (!settled) return;
    }
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}
