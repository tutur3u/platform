/**
 * Shared sandbox harness for roadmap boot-script tests (`src/boot/roadmap-boot.js`).
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const BOOT = readFileSync(
  new URL('./boot/roadmap-boot.js', import.meta.url),
  'utf8'
);

type Fn = (...args: unknown[]) => unknown;

/** Run `source` against a fake page; returns handles to drive it. */
export function boot(
  source: string,
  navigator: object = {},
  stored: Record<string, string> = {},
  { hasDeferredEntry = true }: { hasDeferredEntry?: boolean } = {}
) {
  class FakeHTMLAnchorElement {}
  class FakeSVGAElement {}
  let nextTimerId = 1;
  const listeners = new Map<string, Fn[]>();
  const imports: string[] = [];
  const idle: { run: Fn; timeout?: number }[] = [];
  const frames: Fn[] = [];
  const timers: { id: number; run: Fn; ms: number; cleared: boolean }[] = [];
  let paint: Fn = () => {};
  let finishImport: Fn = () => {};
  let failImport: (err: unknown) => void = () => {};
  const appended: unknown[] = [];
  const assigned: string[] = [];
  const attributes = new Map<string, string>([['data-ui', 'sorbet']]);
  const context = {
    navigator,
    document: {
      readyState: 'complete',
      addEventListener() {},
      documentElement: {
        setAttribute: (name: string, value: string) =>
          attributes.set(name, value),
        getAttribute: (name: string) => attributes.get(name) ?? null,
        removeAttribute: (name: string) => attributes.delete(name),
      },
      head: { append: (node: unknown) => appended.push(node) },
      querySelectorAll: () => [
        { getAttribute: () => '/roadmap/assets/roadmap-Abcd1234.js' },
      ],
      querySelector: () =>
        hasDeferredEntry
          ? {
              getAttribute: () => '/roadmap/assets/index-Abcd1234.js',
            }
          : null,
      createElement: () => ({}),
    },
    URL,
    HTMLAnchorElement: FakeHTMLAnchorElement,
    SVGAElement: FakeSVGAElement,
    window: {
      location: {
        origin: 'https://tuturuuu.com',
        href: 'https://tuturuuu.com/roadmap',
        assign: (url: string) => {
          assigned.push(url);
        },
      },
      localStorage: {
        getItem: (key: string) => stored[key] ?? null,
      },
      requestIdleCallback: (run: Fn, options?: { timeout?: number }) =>
        idle.push({ run, timeout: options?.timeout }),
    } as {
      __roadmapBoot?: { ready?: (navigate: (href: string) => void) => void };
      location: { origin: string; href: string; assign: (url: string) => void };
      localStorage: { getItem: (key: string) => string | null };
      requestIdleCallback: (run: Fn, options?: { timeout?: number }) => void;
    },
    addEventListener: (type: string, fn: Fn) =>
      listeners.set(type, [...(listeners.get(type) ?? []), fn]),
    removeEventListener: (type: string, fn: Fn) =>
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((entry) => entry !== fn)
      ),
    requestAnimationFrame: (fn: Fn) => frames.push(fn),
    setTimeout: (run: Fn, ms: number) => {
      const id = nextTimerId++;
      timers.push({ id, run, ms, cleared: false });
      return id;
    },
    clearTimeout: (id: number) => {
      const entry = timers.find((timer) => timer.id === id);
      if (entry) entry.cleared = true;
    },
    PerformanceObserver: class {
      static supportedEntryTypes = ['largest-contentful-paint', 'paint'];
      constructor(callback: Fn) {
        paint = () => callback({}, this);
      }
      observe() {}
      disconnect() {}
    },
    __import: (src: string) => {
      imports.push(src);
      return new Promise((resolve, reject) => {
        finishImport = resolve as Fn;
        failImport = reject;
      });
    },
  };
  // `import()` is syntax; the sandbox routes it through a recorder.
  vm.runInNewContext(source.replace('import(', '__import('), context);
  return {
    imports,
    idle,
    appended,
    assigned,
    attributes,
    timers,
    window: context.window,
    HTMLAnchorElement: FakeHTMLAnchorElement,
    SVGAElement: FakeSVGAElement,
    fire: (type: string, event: object = {}) => {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    },
    paint: () => paint(),
    finishImport: async () => {
      finishImport();
      await new Promise((resolve) => setImmediate(resolve));
    },
    rejectImport: async (error: unknown = new Error('bundle failed')) => {
      failImport(error);
      await new Promise((resolve) => setImmediate(resolve));
    },
    signalRouterReady: (navigate: (href: string) => void) => {
      context.window.__roadmapBoot?.ready?.(navigate);
    },
    /** Run queued frames and short timers (never the fallback cap). */
    runFrames: (limit = 50) => {
      for (let i = 0; i < limit; i += 1) {
        const frame = frames.shift();
        if (frame) frame();
        const index = timers.findIndex(
          (timer) => !timer.cleared && timer.ms < 1_000
        );
        const timer = index < 0 ? undefined : timers.splice(index, 1)[0];
        if (timer && !timer.cleared) timer.run();
        if (!frame && !timer) break;
      }
    },
    /** Fire all non-cleared timers matching a minimum delay (e.g. 4 s fallback). */
    runTimeoutTimers: (minMs = 1_000) => {
      const due = timers.filter((timer) => !timer.cleared && timer.ms >= minMs);
      for (const timer of due) {
        timer.cleared = true;
        timer.run();
      }
    },
  };
}
