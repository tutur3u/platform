import {
  after,
  bridgeRequest,
  maybeBridgeRequest,
  withBridgeRequest,
} from '../core/request-context';

// Concurrent segments must not publish response state until the router has
// chosen the outcome. Start each from the same request snapshot and replay
// successful writes in page-to-root order, independent of completion time.
export function stagePageEffects(render: () => Promise<void>) {
  const parent = maybeBridgeRequest();
  if (!parent) return { job: render(), commit: (_winner?: unknown) => {} };

  const before = new Headers(parent.responseHeaders);
  const responseHeaders = new Headers(before);
  const initial = new Map(parent.locals);
  const locals = new Map(initial);
  const effects: (() => void)[] = [];
  const observations: [string, unknown][] = [];
  const job = withBridgeRequest(
    {
      ...parent,
      cookieSource: new Headers(parent.cookieSource),
      responseHeaders,
      locals,
      waitUntil:
        parent.waitUntil &&
        ((work) => {
          // Supplied promises are already running. Observe failures even if
          // this segment loses and its registration is discarded.
          void work.catch(() => {});
          effects.push(() => parent.waitUntil?.(work));
        }),
      observeNavigation: (href, result) => {
        observations.push([href, result]);
      },
    },
    () => {
      const context = bridgeRequest();
      context.deferAfter = (task) => effects.push(() => after(task));
      context.recordCookie = (update) => effects.push(() => update(parent));
      return render();
    }
  );

  const commit = (winner?: unknown) => {
    const headers = parent.responseHeaders;
    for (const name of before.keys()) {
      if (name !== 'set-cookie' && !responseHeaders.has(name))
        headers.delete(name);
    }
    for (const [name, value] of responseHeaders) {
      if (name !== 'set-cookie' && before.get(name) !== value)
        headers.set(name, value);
    }
    const previous = new Set(before.getSetCookie());
    for (const value of responseHeaders.getSetCookie()) {
      if (!previous.has(value)) headers.append('set-cookie', value);
    }
    for (const [key, value] of locals) {
      if (!initial.has(key) || value !== initial.get(key))
        parent.locals.set(key, value);
    }
    for (const effect of effects) effect();
    for (const [href, result] of observations) {
      if (result !== winner || !winner) continue;
      try {
        parent.observeNavigation?.(href, result);
      } catch {
        // A diagnostic hook must not replace a redirect.
      }
    }
  };
  return { job, commit };
}
