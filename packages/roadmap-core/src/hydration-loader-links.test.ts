/**
 * Pre-hydration same-app link handoff and bounded fallback tests for
 * `src/boot/roadmap-boot.js` (imported via `src/hydration-loader.test.ts`).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BOOT, boot } from './hydration-loader-test-harness.ts';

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

describe('perf: pre-hydration link handoff and bounded fallback', () => {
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
