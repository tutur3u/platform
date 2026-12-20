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
 * 3. First tap: a click on a button or a plain primary click on an unhydrated
 *    same-app HTML anchor (/roadmap...) is held (stopped and prevented for
 *    same-app links so no document reload happens), shown as pending at once,
 *    and replayed once React has attached a router click handler. If the
 *    bundle import hangs/rejects, hydration fails, or the hydrated anchor has
 *    no router click handler, a bounded one-shot fallback navigates to the
 *    validated href captured at click time and future clicks stay native.
 *    Modified clicks, SVG anchors, cross-app/cross-origin links,
 *    target/download links, <summary> and popover buttons (popovertarget: the
 *    (i) explanations and tooltips) keep their native behaviour.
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
  var REPLAY_TIMEOUT_MS = 4000;
  var PENDING = 'data-roadmap-pending';
  var options = { capture: true, passive: true };
  var started = false;
  var importFailed = false;
  var pending = null;
  var pendingHref = null;
  var fallbackTimer = null;

  function getReactProps(element) {
    var keys = Object.keys(element);
    for (var i = 0; i < keys.length; i += 1) {
      if (keys[i].indexOf('__reactProps') === 0) return element[keys[i]];
    }
    return null;
  }

  function hydrated(element) {
    return getReactProps(element) !== null;
  }

  function isHtmlAnchor(element) {
    if (!element || typeof element.click !== 'function') return false;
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
      return url.pathname + url.search + url.hash;
    } catch (error) {
      return null;
    }
  }

  function clearFallbackTimer() {
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function fallbackPending() {
    clearFallbackTimer();
    var element = pending;
    var href = pendingHref;
    pending = null;
    pendingHref = null;
    if (element && element.isConnected) element.removeAttribute(PENDING);
    if (href && window.location && window.location.assign)
      window.location.assign(href);
  }

  function handleImportFailure() {
    importFailed = true;
    started = false;
    fallbackPending();
  }

  function replay() {
    var frames = 0;
    function tick() {
      var element = pending;
      if (!element || !element.isConnected) {
        clearFallbackTimer();
        pending = null;
        pendingHref = null;
        return;
      }
      var props = getReactProps(element);
      if (props) {
        if (pendingHref !== null && typeof props.onClick !== 'function') {
          fallbackPending();
          return;
        }
        clearFallbackTimer();
        pending = null;
        pendingHref = null;
        element.removeAttribute(PENDING);
        element.click();
        return;
      }
      frames += 1;
      if (frames < 600) requestAnimationFrame(tick);
      else fallbackPending();
    }
    tick();
  }

  function importEntry() {
    var entry = document.querySelector('script[data-roadmap-entry]');
    if (!entry) {
      handleImportFailure();
      return;
    }
    import(entry.getAttribute('src')).then(replay, handleImportFailure);
  }

  function start() {
    if (started || importFailed) return;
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
  function hold(element, href) {
    clearFallbackTimer();
    if (pending && pending !== element) pending.removeAttribute(PENDING);
    pending = element;
    pendingHref = href || null;
    element.setAttribute(PENDING, '');
    if (pendingHref !== null)
      fallbackTimer = setTimeout(fallbackPending, REPLAY_TIMEOUT_MS);
    if (!element.hasAttribute('aria-pressed')) return;
    var group = element.parentNode ? element.parentNode.children : [];
    for (var i = 0; i < group.length; i += 1)
      if (group[i] !== element && group[i].hasAttribute('aria-pressed'))
        group[i].setAttribute('aria-pressed', 'false');
    element.setAttribute('aria-pressed', 'true');
  }

  for (var k = 0; k < INTENTS.length; k += 1)
    addEventListener(INTENTS[k], start, options);
  addEventListener(
    'click',
    function (event) {
      if (importFailed) return;
      var target = event.target;
      var button = target && target.closest ? target.closest('button') : null;
      if (button) {
        if (button.hasAttribute('popovertarget') || hydrated(button)) return;
        hold(button, null);
        event.stopImmediatePropagation();
        start();
        replay();
        return;
      }
      var link = target && target.closest ? target.closest('a[href]') : null;
      if (!link || hydrated(link)) return;
      var safeHref = validatedSameAppHref(link, event);
      if (!safeHref) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      hold(link, safeHref);
      start();
      replay();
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
