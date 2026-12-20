/*
 * Roadmap boot script: an async, same-origin, hashed asset in <head>. It
 * needs no inline-script hash in the CSP, never blocks rendering, and at
 * ~2 KB runs as soon as it arrives, before the stylesheet allows a paint.
 * See src/defer-hydration.ts and src/lite-mode.ts for the contract.
 *
 * 0. Experimental design: the server renders the roadmap in Sorbet
 *    (html[data-ui="sorbet"]). A device whose shared switch is stored off
 *    gets the classic design before the first paint, as ExperimentalUiSync
 *    would after hydration, so the page never flips.
 * 1. Lite mode: mark html[data-lite] before the first paint on devices with
 *    four or fewer cores, 4 GB or less of memory, or Data Saver.
 * 2. Hydration loader: on the first pointerdown, touchstart, keydown or
 *    focusin, or in an idle period within 1 s of the largest contentful
 *    paint (4 s at the latest), turn the inert roadmap-modulepreload hints
 *    into modulepreload links (the fetch starts), then import the entry one
 *    frame later so the tap that started it paints first.
 * 3. First tap: a click on a button that React has not hydrated yet is held
 *    (stopped, so React never sees it twice), shown as pressed at once, and
 *    clicked again as soon as React has attached that button's props.
 *    When hydration is deferred (script[data-roadmap-entry] present) and
 *    before the router signals readiness via window.__roadmapBoot.ready, a
 *    plain primary click on a same-app HTML anchor (/roadmap...) captures the
 *    validated href at click time, prevents a document reload, and hands the
 *    href directly to the router once ready (without relying on private React
 *    props or DOM node survival). On import failure or a single non-restarted
 *    bounded timeout, a one-shot native fallback navigates to the captured
 *    href and subsequent link clicks stay native. Modified clicks, SVG
 *    anchors, cross-app/cross-origin links, target/download links, <summary>
 *    and popover buttons keep their native behaviour.
 */
(function () {
  var root = document.documentElement;
  try {
    // packages/ui sorbet-ui.ts: SORBET_UI_STORAGE_KEY and applySorbetUi.
    if (
      window.localStorage.getItem('tuturuuu:experimental-sorbet-ui') ===
        'false' &&
      root.getAttribute('data-ui') === 'sorbet'
    )
      root.removeAttribute('data-ui');
  } catch (error) {}
  try {
    var nav = navigator;
    var cores = nav.hardwareConcurrency;
    var memory = nav.deviceMemory;
    if (
      (cores && cores <= 4) ||
      (memory && memory <= 4) ||
      (nav.connection && nav.connection.saveData)
    )
      root.setAttribute('data-lite', '');
  } catch (error) {}

  var INTENTS = ['pointerdown', 'touchstart', 'keydown', 'focusin'];
  var IDLE_TIMEOUT_MS = 1000;
  var FALLBACK_MS = 4000;
  var LINK_HANDOFF_TIMEOUT_MS = 4000;
  var PENDING = 'data-roadmap-pending';
  var options = { capture: true, passive: true };
  var started = false;
  var routerReady = false;
  var bypassLinks = false;
  var pendingButton = null;
  var pendingLink = null;
  var pendingHref = null;
  var linkFallbackTimer = null;

  function hydrated(element) {
    return Object.keys(element).some(function (key) {
      return key.indexOf('__reactProps') === 0;
    });
  }

  function isHtmlAnchor(element) {
    if (!element) return false;
    if (typeof HTMLAnchorElement === 'function')
      return element instanceof HTMLAnchorElement;
    return (
      typeof element.tagName === 'string' &&
      element.tagName.toUpperCase() === 'A' &&
      (!element.namespaceURI ||
        element.namespaceURI === 'http://www.w3.org/1999/xhtml')
    );
  }

  function whenParsed(run) {
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  }

  function validatedSameAppHref(link, event) {
    if (
      !isHtmlAnchor(link) ||
      event.defaultPrevented ||
      (event.button || 0) !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      link.hasAttribute('download')
    )
      return null;
    var linkTarget = link.getAttribute('target');
    if (linkTarget && linkTarget !== '_self') return null;
    var href = link.getAttribute('href');
    if (!href || href.charAt(0) === '#') return null;
    var loc = window.location;
    if (!loc || !loc.href) return null;
    try {
      var url = new URL(href, loc.href);
      if (url.origin !== loc.origin) return null;
      if (
        url.pathname !== '/roadmap' &&
        url.pathname.indexOf('/roadmap/') !== 0
      )
        return null;
      if (/\.[a-z0-9]+$/i.test(url.pathname)) return null;
      return url.pathname + url.search + url.hash;
    } catch (error) {
      return null;
    }
  }

  function clearPendingLink() {
    if (linkFallbackTimer !== null) {
      clearTimeout(linkFallbackTimer);
      linkFallbackTimer = null;
    }
    if (pendingLink && pendingLink.isConnected)
      pendingLink.removeAttribute(PENDING);
    pendingLink = null;
    pendingHref = null;
  }

  function fallbackPendingLink() {
    var href = pendingHref;
    bypassLinks = true;
    clearPendingLink();
    if (href && window.location && window.location.assign)
      window.location.assign(href);
  }

  function handoffToRouter(navigate) {
    routerReady = true;
    var href = pendingHref;
    clearPendingLink();
    if (href && typeof navigate === 'function') navigate(href);
  }

  window.__roadmapBoot = { ready: handoffToRouter };

  function replayButton() {
    var frames = 0;
    function tick() {
      var button = pendingButton;
      if (!button || !button.isConnected) return;
      if (hydrated(button)) {
        pendingButton = null;
        button.removeAttribute(PENDING);
        button.click();
        return;
      }
      frames += 1;
      if (frames < 600) requestAnimationFrame(tick);
    }
    tick();
  }

  function handleImportFailure() {
    started = false;
    fallbackPendingLink();
  }

  function importEntry() {
    var entry = document.querySelector('script[data-roadmap-entry]');
    if (!entry) {
      handleImportFailure();
      return;
    }
    import(entry.getAttribute('src')).then(replayButton, handleImportFailure);
  }

  function start() {
    if (started) return;
    started = true;
    for (var i = 0; i < INTENTS.length; i += 1)
      removeEventListener(INTENTS[i], start, options);
    whenParsed(function () {
      var hints = document.querySelectorAll(
        'link[rel="roadmap-modulepreload"]'
      );
      for (var j = 0; j < hints.length; j += 1) {
        var link = document.createElement('link');
        link.rel = 'modulepreload';
        link.href = hints[j].getAttribute('href');
        document.head.append(link);
      }
      requestAnimationFrame(function () {
        setTimeout(importEntry, 0);
      });
    });
  }

  /** Show the held tap at once: a pending state, and a pressed toggle. */
  function holdButton(button) {
    clearPendingLink();
    if (pendingButton && pendingButton !== button)
      pendingButton.removeAttribute(PENDING);
    pendingButton = button;
    button.setAttribute(PENDING, '');
    if (!button.hasAttribute('aria-pressed')) return;
    var group = button.parentNode ? button.parentNode.children : [];
    for (var i = 0; i < group.length; i += 1)
      if (group[i] !== button && group[i].hasAttribute('aria-pressed'))
        group[i].setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
  }

  function holdLink(link, safeHref) {
    if (pendingLink && pendingLink !== link && pendingLink.isConnected)
      pendingLink.removeAttribute(PENDING);
    pendingLink = link;
    pendingHref = safeHref;
    link.setAttribute(PENDING, '');
    // Arm the bounded fallback once; repeated clicks never extend the deadline.
    if (linkFallbackTimer === null)
      linkFallbackTimer = setTimeout(
        fallbackPendingLink,
        LINK_HANDOFF_TIMEOUT_MS
      );
  }

  for (var k = 0; k < INTENTS.length; k += 1)
    addEventListener(INTENTS[k], start, options);
  addEventListener(
    'click',
    function (event) {
      var target = event.target;
      var button = target && target.closest ? target.closest('button') : null;
      if (button) {
        if (button.hasAttribute('popovertarget') || hydrated(button)) return;
        holdButton(button);
        event.stopImmediatePropagation();
        start();
        replayButton();
        return;
      }
      if (routerReady || bypassLinks) return;
      if (!document.querySelector('script[data-roadmap-entry]')) return;
      var link = target && target.closest ? target.closest('a[href]') : null;
      if (!link) return;
      var safeHref = validatedSameAppHref(link, event);
      if (!safeHref) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      holdLink(link, safeHref);
      start();
    },
    true
  );

  function idle() {
    (
      window.requestIdleCallback ||
      function (run) {
        return setTimeout(run, 1);
      }
    )(start, { timeout: IDLE_TIMEOUT_MS });
  }
  try {
    var types = PerformanceObserver.supportedEntryTypes || [];
    new PerformanceObserver(function (list, observer) {
      observer.disconnect();
      idle();
    }).observe({
      type:
        types.indexOf('largest-contentful-paint') >= 0
          ? 'largest-contentful-paint'
          : 'paint',
      buffered: true,
    });
  } catch (error) {
    idle();
  }
  setTimeout(start, FALLBACK_MS);
})();
