/**
 * D79 tests for the boot script (src/boot/roadmap-boot.js): the hydration
 * loader and lite mode, run in a sandbox with a fake document (via
 * src/roadmap-data.test.ts). Each check runs the real script and a broken
 * variant that must fail it.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import vm from 'node:vm';
import {
  DEFERRED_ENTRY_ATTRIBUTE,
  DEFERRED_PRELOAD_REL,
  FALLBACK_MS,
  IDLE_TIMEOUT_MS,
  INTENT_EVENTS,
} from './defer-hydration.ts';
import { isLiteDevice } from './lite-mode.ts';

const BOOT = readFileSync(
  new URL('./boot/roadmap-boot.js', import.meta.url),
  'utf8'
);

type Fn = (...args: unknown[]) => unknown;

/** Run `source` against a fake page; returns handles to drive it. */
function boot(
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

/** A fake <button>; `hydrate()` attaches React props the way React DOM does. */
function fakeButton() {
  const attrs = new Map<string, string>();
  const button = {
    isConnected: true,
    clicks: 0,
    parentNode: null,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    removeAttribute: (name: string) => attrs.delete(name),
    hasAttribute: (name: string) => attrs.has(name),
    attrs,
    click() {
      button.clicks += 1;
    },
    closest: (selector: string) => (selector === 'button' ? button : null),
    hydrate() {
      (button as Record<string, unknown>).__reactProps$abc = {};
    },
  };
  return button;
}

/** True when any intent event starts exactly one bundle import. */
function startsOnIntent(source: string) {
  return INTENT_EVENTS.every((type) => {
    const page = boot(source);
    if (page.imports.length) return false;
    page.fire(type);
    // The fetch starts at once; the import waits a frame so the tap paints.
    const fetchedAtOnce = page.appended.length === 1 && !page.imports.length;
    page.fire(type);
    page.fire('pointerdown');
    page.runFrames();
    return (
      fetchedAtOnce && page.imports.length === 1 && page.appended.length === 1
    );
  });
}

/** True when the first click on an unhydrated button runs once, after hydration. */
async function replaysFirstClick(source: string) {
  const page = boot(source);
  const button = fakeButton();
  let stopped = false;
  page.fire('click', {
    target: button,
    stopImmediatePropagation: () => {
      stopped = true;
    },
  });
  page.runFrames(3);
  const clicks = () => button.clicks;
  if (clicks() !== 0 || page.imports.length !== 1) return false;
  await page.finishImport();
  button.hydrate();
  page.runFrames();
  page.runFrames();
  return stopped && clicks() === 1;
}

describe('perf: the bundle loads at the first intent or just after the LCP', () => {
  it('nothing loads before an intent or a paint is reported', () => {
    const page = boot(BOOT);
    assert.deepEqual(page.imports, []);
    assert.equal(page.idle.length, 0);
  });

  it('the first pointerdown, touchstart, keydown or focusin starts it, once', () => {
    assert.equal(startsOnIntent(BOOT), true);
    // Broken variant: a loader that ignores intent waits for the paint.
    const noIntent = BOOT.replace(
      "var INTENTS = ['pointerdown', 'touchstart', 'keydown', 'focusin'];",
      'var INTENTS = [];'
    );
    assert.notEqual(noIntent, BOOT);
    assert.equal(startsOnIntent(noIntent), false);
  });

  it('after the largest contentful paint it loads in an idle period, within 1 s', () => {
    const page = boot(BOOT);
    page.paint();
    assert.equal(page.idle.length, 1);
    assert.ok((page.idle[0]?.timeout ?? Infinity) <= IDLE_TIMEOUT_MS);
    assert.ok(IDLE_TIMEOUT_MS <= 1_000);
    page.idle[0]?.run();
    page.runFrames();
    assert.equal(page.imports.length, 1);
  });

  it('the first click on a button is replayed once React has hydrated it', async () => {
    assert.equal(await replaysFirstClick(BOOT), true);
    // Broken variant: without the click recorder the first tap is lost.
    const noReplay = BOOT.replace(
      "addEventListener(\n    'click',",
      "void(\n    'click',"
    );
    assert.notEqual(noReplay, BOOT);
    assert.equal(await replaysFirstClick(noReplay), false);
  });

  it('a popover button (an (i) or a tooltip) opens natively on the first tap', () => {
    /** True when the boot script neither holds nor replays the tap. */
    const native = (source: string) => {
      const page = boot(source);
      const button = fakeButton();
      button.setAttribute('popovertarget', 'status-method');
      let stopped = false;
      page.fire('click', {
        target: button,
        stopImmediatePropagation: () => {
          stopped = true;
        },
      });
      button.hydrate();
      page.runFrames();
      return (
        !stopped &&
        button.clicks === 0 &&
        !button.attrs.has('data-roadmap-pending')
      );
    };
    assert.equal(native(BOOT), true);
    // Broken variant: held and replayed, the replayed click toggles the
    // popover the native tap opened shut again.
    const held = BOOT.replace("button.hasAttribute('popovertarget') || ", '');
    assert.notEqual(held, BOOT);
    assert.equal(native(held), false);
  });

  type FakeHtmlLink = {
    tagName: string;
    namespaceURI: string;
    isConnected: boolean;
    attrs: Map<string, string>;
    setAttribute: (name: string, value: string) => void;
    getAttribute: (name: string) => string | null;
    removeAttribute: (name: string) => void;
    hasAttribute: (name: string) => boolean;
    closest: (selector: string) => FakeHtmlLink | null;
  };

  function fakeHtmlLink(
    page: ReturnType<typeof boot>,
    href: string,
    extraAttrs: Record<string, string> = {}
  ): FakeHtmlLink {
    const attrs = new Map<string, string>([
      ['href', href],
      ...Object.entries(extraAttrs),
    ]);
    const link: FakeHtmlLink = Object.assign(new page.HTMLAnchorElement(), {
      tagName: 'A',
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      isConnected: true,
      attrs,
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      getAttribute: (name: string) => attrs.get(name) ?? null,
      removeAttribute: (name: string) => attrs.delete(name),
      hasAttribute: (name: string) => attrs.has(name),
      closest: (selector: string) => (selector === 'a[href]' ? link : null),
    });
    return link;
  }

  function fakeSvgLink(page: ReturnType<typeof boot>, href: string) {
    const attrs = new Map<string, string>([['href', href]]);
    const svgLink: {
      tagName: string;
      namespaceURI: string;
      isConnected: boolean;
      attrs: Map<string, string>;
      getAttribute: (name: string) => string | null;
      hasAttribute: (name: string) => boolean;
      setAttribute: (name: string, value: string) => void;
      removeAttribute: (name: string) => void;
      closest: (selector: string) => unknown;
    } = Object.assign(new page.SVGAElement(), {
      tagName: 'a',
      namespaceURI: 'http://www.w3.org/2000/svg',
      isConnected: true,
      attrs,
      getAttribute: (name: string) => attrs.get(name) ?? null,
      hasAttribute: (name: string) => attrs.has(name),
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
      closest: (selector: string) => (selector === 'a[href]' ? svgLink : null),
    });
    return svgLink;
  }

  it('non-interactive elements are left to the browser', () => {
    const page = boot(BOOT);
    let stopped = false;
    page.fire('click', {
      target: { closest: () => null },
      stopImmediatePropagation: () => {
        stopped = true;
      },
    });
    assert.equal(stopped, false);
  });

  it('hands off pre-hydration same-app HTML links directly to the router even if hydration replaces the anchor', async () => {
    const runHandoff = async (source: string, href: string) => {
      const page = boot(source);
      const link = fakeHtmlLink(page, href);
      let prevented = false;
      let stopped = false;
      page.fire('click', {
        button: 0,
        target: link,
        preventDefault: () => {
          prevented = true;
        },
        stopImmediatePropagation: () => {
          stopped = true;
        },
      });
      page.runFrames(3);
      if (
        !prevented ||
        !stopped ||
        !link.attrs.has('data-roadmap-pending') ||
        page.imports.length !== 1
      )
        return false;

      // Simulate hydration replacing/disconnecting the clicked DOM node and
      // mutating its href; handoff still routes to the click-time validated href.
      link.isConnected = false;
      link.setAttribute('href', 'https://evil.invalid/replaced');

      await page.finishImport();
      const navigated: string[] = [];
      page.signalRouterReady((targetHref) => navigated.push(targetHref));
      page.runTimeoutTimers();

      const expected = new URL(href, 'https://tuturuuu.com/roadmap');
      const expectedRelative = `${expected.pathname}${expected.search}${expected.hash}`;

      // After router readiness, subsequent clicks bypass boot interception
      // without inspecting any React private properties.
      const nextLink = fakeHtmlLink(page, '/roadmap/vi');
      let nextPrevented = false;
      page.fire('click', {
        button: 0,
        target: nextLink,
        preventDefault: () => {
          nextPrevented = true;
        },
        stopImmediatePropagation() {},
      });

      return (
        navigated.length === 1 &&
        navigated[0] === expectedRelative &&
        page.assigned.length === 0 &&
        nextPrevented === false
      );
    };

    for (const href of [
      '/roadmap/day-plan',
      '/roadmap/vi',
      '/roadmap',
      'https://tuturuuu.com/roadmap/day-plan?tab=live',
    ]) {
      assert.equal(await runHandoff(BOOT, href), true, href);
    }

    // Mutant 1: dropping the anchor branch lets pre-hydration clicks reload.
    const withoutAnchorBranch = BOOT.replace(
      "var link = target && target.closest ? target.closest('a[href]') : null;",
      'var link = null;'
    );
    assert.notEqual(withoutAnchorBranch, BOOT);
    assert.equal(
      await runHandoff(withoutAnchorBranch, '/roadmap/day-plan'),
      false
    );

    // Mutant 2: dropping the routerReady handoff leaves clicks unrouted.
    const withoutReadyHandoff = BOOT.replace(
      "if (href && typeof navigate === 'function') navigate(href);",
      'void 0;'
    );
    assert.notEqual(withoutReadyHandoff, BOOT);
    assert.equal(
      await runHandoff(withoutReadyHandoff, '/roadmap/day-plan'),
      false
    );
  });

  it('enforces a single non-restarted bounded timeout and falls back once to the click-time validated href on hang or rejection', async () => {
    const checkHangAndNoRestart = (source: string) => {
      const page = boot(source);
      const first = fakeHtmlLink(page, '/roadmap/day-plan');
      page.fire('click', {
        button: 0,
        target: first,
        preventDefault() {},
        stopImmediatePropagation() {},
      });
      const armedAfterFirst = page.timers.filter(
        (timer) => !timer.cleared && timer.ms === 4_000
      ).length;

      // Second click updates target href without restarting the 4 s timer.
      const second = fakeHtmlLink(page, '/roadmap/vi?from=second');
      page.fire('click', {
        button: 0,
        target: second,
        preventDefault() {},
        stopImmediatePropagation() {},
      });
      // Mutating DOM attribute after click must never affect fallback URL.
      second.setAttribute('href', 'https://evil.invalid/phish');
      const armedAfterSecond = page.timers.filter(
        (timer) => !timer.cleared && timer.ms === 4_000
      ).length;

      page.runTimeoutTimers(4_000);
      page.runTimeoutTimers(4_000);

      // After timeout fail-safe, subsequent clicks stay native immediately.
      const third = fakeHtmlLink(page, '/roadmap/day-plan');
      let thirdPrevented = false;
      page.fire('click', {
        button: 0,
        target: third,
        preventDefault: () => {
          thirdPrevented = true;
        },
        stopImmediatePropagation() {},
      });

      return (
        armedAfterFirst === armedAfterSecond &&
        page.assigned.length === 1 &&
        page.assigned[0] === '/roadmap/vi?from=second' &&
        !second.attrs.has('data-roadmap-pending') &&
        thirdPrevented === false
      );
    };
    assert.equal(checkHangAndNoRestart(BOOT), true);

    // Mutant (time bound): removing the single bounded link fallback timer fails.
    const withoutLinkTimeout = BOOT.replace(
      /linkFallbackTimer\s*=\s*setTimeout\(\s*fallbackPendingLink,\s*LINK_HANDOFF_TIMEOUT_MS\s*\);/,
      'void 0;'
    );
    assert.notEqual(withoutLinkTimeout, BOOT);
    assert.equal(checkHangAndNoRestart(withoutLinkTimeout), false);

    // Mutant (timer restart): unconditionally re-arming the timer fails.
    const restartsTimer = BOOT.replace(
      /if\s*\(linkFallbackTimer\s*===\s*null\)\s*linkFallbackTimer\s*=\s*setTimeout\(/,
      'linkFallbackTimer = setTimeout('
    );
    assert.notEqual(restartsTimer, BOOT);
    assert.equal(checkHangAndNoRestart(restartsTimer), false);

    const checkImportReject = async (source: string) => {
      const page = boot(source);
      const first = fakeHtmlLink(page, '/roadmap/day-plan');
      page.fire('click', {
        button: 0,
        target: first,
        preventDefault() {},
        stopImmediatePropagation() {},
      });
      first.setAttribute('href', 'https://evil.invalid/after-reject');
      page.runFrames(3);
      await page.rejectImport(new Error('network error'));

      const second = fakeHtmlLink(page, '/roadmap/vi');
      let secondPrevented = false;
      page.fire('click', {
        button: 0,
        target: second,
        preventDefault: () => {
          secondPrevented = true;
        },
        stopImmediatePropagation() {},
      });
      return (
        page.assigned.length === 1 &&
        page.assigned[0] === '/roadmap/day-plan' &&
        secondPrevented === false
      );
    };
    assert.equal(await checkImportReject(BOOT), true);

    // Mutant (import reject fallback): skipping fallback on rejection drops click.
    const noRejectFallback = BOOT.replace(
      /function handleImportFailure\(\) \{[\s\S]*?\}/,
      'function handleImportFailure() { started = false; }'
    );
    assert.notEqual(noRejectFallback, BOOT);
    assert.equal(await checkImportReject(noRejectFallback), false);

    // Mutant (post-rejection bypass): dropping bypassLinks swallows later clicks.
    const noBypassOnReject = BOOT.replace('bypassLinks = true;', 'void 0;');
    assert.notEqual(noBypassOnReject, BOOT);
    assert.equal(await checkImportReject(noBypassOnReject), false);
  });

  it('leaves SVG anchors, non-deferred pages, modified/middle clicks, target/download, hash, and cross-app links native', () => {
    const checkSvgNative = (source: string) => {
      const page = boot(source);
      const svg = fakeSvgLink(page, '/roadmap/day-plan');
      let prevented = false;
      let stopped = false;
      page.fire('click', {
        button: 0,
        target: svg,
        preventDefault: () => {
          prevented = true;
        },
        stopImmediatePropagation: () => {
          stopped = true;
        },
      });
      return !prevented && !stopped && !svg.attrs.has('data-roadmap-pending');
    };
    assert.equal(checkSvgNative(BOOT), true);
    const withoutHtmlGuard = BOOT.replace('!isHtmlAnchor(link) ||', 'false ||');
    assert.notEqual(withoutHtmlGuard, BOOT);
    assert.equal(checkSvgNative(withoutHtmlGuard), false);

    // Non-deferred document (no script[data-roadmap-entry]) never intercepts.
    const nonDeferred = boot(BOOT, {}, {}, { hasDeferredEntry: false });
    const plainLink = fakeHtmlLink(nonDeferred, '/roadmap/day-plan');
    let nonDeferredPrevented = false;
    nonDeferred.fire('click', {
      button: 0,
      target: plainLink,
      preventDefault: () => {
        nonDeferredPrevented = true;
      },
      stopImmediatePropagation() {},
    });
    assert.equal(nonDeferredPrevented, false);

    const cases: Array<{
      label: string;
      href: string;
      attrs?: Record<string, string>;
      event?: Record<string, unknown>;
    }> = [
      { label: 'metaKey', href: '/roadmap/day-plan', event: { metaKey: true } },
      { label: 'ctrlKey', href: '/roadmap/day-plan', event: { ctrlKey: true } },
      {
        label: 'shiftKey',
        href: '/roadmap/day-plan',
        event: { shiftKey: true },
      },
      { label: 'altKey', href: '/roadmap/day-plan', event: { altKey: true } },
      {
        label: 'middle click',
        href: '/roadmap/day-plan',
        event: { button: 1 },
      },
      {
        label: 'target=_blank',
        href: '/roadmap/day-plan',
        attrs: { target: '_blank' },
      },
      {
        label: 'download',
        href: '/roadmap/day-plan',
        attrs: { download: '' },
      },
      { label: 'hash link', href: '#tracks' },
      { label: 'cross-app path', href: '/tasks' },
      { label: 'sibling prefix', href: '/roadmap-other' },
      { label: 'cross-origin', href: 'https://github.com/tutur3u/platform' },
      { label: 'protocol-relative', href: '//example.invalid/roadmap' },
      { label: 'file-extension asset', href: '/roadmap/sitemap.xml' },
    ];

    for (const testCase of cases) {
      const page = boot(BOOT);
      const link = fakeHtmlLink(page, testCase.href, testCase.attrs);
      let prevented = false;
      let stopped = false;
      page.fire('click', {
        button: 0,
        target: link,
        preventDefault: () => {
          prevented = true;
        },
        stopImmediatePropagation: () => {
          stopped = true;
        },
        ...testCase.event,
      });
      assert.equal(prevented, false, testCase.label);
      assert.equal(stopped, false, testCase.label);
      assert.equal(
        link.attrs.has('data-roadmap-pending'),
        false,
        testCase.label
      );
    }
  });
});

describe('perf: the boot script matches the documented contract', () => {
  it('uses the same intents, timeouts and attributes as defer-hydration.ts', () => {
    assert.ok(
      BOOT.includes(
        `var INTENTS = ${JSON.stringify(INTENT_EVENTS).replaceAll('"', "'").replaceAll(',', ', ')};`
      )
    );
    assert.ok(BOOT.includes(`var IDLE_TIMEOUT_MS = ${IDLE_TIMEOUT_MS};`));
    assert.ok(BOOT.includes(`var FALLBACK_MS = ${FALLBACK_MS};`));
    assert.ok(BOOT.includes(`link[rel="${DEFERRED_PRELOAD_REL}"]`));
    assert.ok(BOOT.includes(`script[${DEFERRED_ENTRY_ATTRIBUTE}]`));
    assert.ok(!/prefetch|prerender|speculationrules/i.test(BOOT));
    assert.ok(!BOOT.includes('/roadmap/assets/'));
  });

  it('a held tap shows as pressed at once, before hydration', () => {
    const page = boot(BOOT);
    const button = fakeButton();
    button.setAttribute('aria-pressed', 'false');
    page.fire('click', { target: button, stopImmediatePropagation() {} });
    assert.equal(button.attrs.get('aria-pressed'), 'true');
    assert.ok(button.attrs.has('data-roadmap-pending'));
  });
});

describe('perf: lite mode is decided before the first paint', () => {
  const devices = [
    { hardwareConcurrency: 4, deviceMemory: 8 },
    { hardwareConcurrency: 8, deviceMemory: 2 },
    { hardwareConcurrency: 8, deviceMemory: 8, connection: { saveData: true } },
    { hardwareConcurrency: 12, deviceMemory: 8 },
    {},
  ];
  const lite = (source: string, device: object) =>
    boot(source, device).attributes.has('data-lite');

  it('the boot script and the pure decision agree on every device', () => {
    assert.deepEqual(
      devices.map((device) => isLiteDevice(device)),
      [true, true, true, false, false]
    );
    for (const device of devices)
      assert.equal(lite(BOOT, device), isLiteDevice(device));
    // Broken variant: a script with the wrong threshold disagrees.
    const broken = BOOT.replace(
      '(cores && cores <= 4)',
      '(cores && cores <= 2)'
    );
    assert.notEqual(broken, BOOT);
    assert.ok(devices.some((d) => lite(broken, d) !== isLiteDevice(d)));
  });

  it('the boot script is async, so it never blocks the first paint', () => {
    assert.match(
      readFileSync(new URL('./boot.ts', import.meta.url), 'utf8'),
      /return \{ src: bootUrl, async: true \};/
    );
  });

  it('both page heads render the boot script ahead of everything else they add', () => {
    for (const head of ['./pages/roadmap-head.ts', './pages/edufest-head.ts'])
      assert.match(
        readFileSync(new URL(head, import.meta.url), 'utf8'),
        /scripts: \[\s*bootScript\(\),/,
        head
      );
  });
});

it('D79: a device that turned the experimental design off gets the classic design before paint', () => {
  const key = 'tuturuuu:experimental-sorbet-ui';
  // No stored choice, or on: the server's Sorbet stays.
  assert.equal(boot(BOOT).attributes.get('data-ui'), 'sorbet');
  assert.equal(
    boot(BOOT, {}, { [key]: 'true' }).attributes.get('data-ui'),
    'sorbet'
  );
  // Stored off: removed before the first paint.
  assert.equal(
    boot(BOOT, {}, { [key]: 'false' }).attributes.has('data-ui'),
    false
  );
  // Broken variant: a boot script without the step leaves Sorbet on, and the
  // page flips to the classic design only after hydration.
  const without = BOOT.replace("root.removeAttribute('data-ui');", 'void 0;');
  assert.notEqual(without, BOOT);
  assert.equal(
    boot(without, {}, { [key]: 'false' }).attributes.get('data-ui'),
    'sorbet'
  );
});
