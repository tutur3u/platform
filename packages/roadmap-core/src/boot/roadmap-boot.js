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
 * 3. First tap: a click on a button or a plain primary click on a same-app
 *    link (/roadmap...) that React has not hydrated yet is held (stopped and
 *    prevented for same-app links so no document reload happens), shown as
 *    pending at once, and clicked again as soon as React has attached props so
 *    the router handles it. Modified clicks, cross-app/cross-origin links,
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
  var PENDING = 'data-roadmap-pending';
  var options = { capture: true, passive: true };
  var started = false;
  var pending = null;

  function hydrated(element) {
    return Object.keys(element).some(function (key) {
      return key.indexOf('__reactProps') === 0;
    });
  }

  function whenParsed(run) {
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  }

  function isSameAppLink(link, event) {
    if (
      event.defaultPrevented ||
      (event.button || 0) !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      link.hasAttribute('download')
    )
      return false;
    var linkTarget = link.getAttribute('target');
    if (linkTarget && linkTarget !== '_self') return false;
    var href = link.getAttribute('href');
    if (!href || href.charAt(0) === '#') return false;
    var loc = window.location;
    if (!loc || !loc.href) return false;
    try {
      var url = new URL(href, loc.href);
      if (url.origin !== loc.origin) return false;
      return (
        url.pathname === '/roadmap' || url.pathname.indexOf('/roadmap/') === 0
      );
    } catch (error) {
      return false;
    }
  }

  function replay() {
    var frames = 0;
    function tick() {
      var element = pending;
      if (!element || !element.isConnected) return;
      if (hydrated(element)) {
        pending = null;
        element.removeAttribute(PENDING);
        element.click();
        return;
      }
      frames += 1;
      if (frames < 600) requestAnimationFrame(tick);
    }
    tick();
  }

  function fallbackPending() {
    var element = pending;
    if (!element || !element.isConnected) return;
    pending = null;
    element.removeAttribute(PENDING);
    var href = element.getAttribute && element.getAttribute('href');
    if (href && window.location && window.location.assign)
      window.location.assign(href);
  }

  function importEntry() {
    var entry = document.querySelector('script[data-roadmap-entry]');
    if (entry) import(entry.getAttribute('src')).then(replay, fallbackPending);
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
  function hold(element) {
    if (pending && pending !== element) pending.removeAttribute(PENDING);
    pending = element;
    element.setAttribute(PENDING, '');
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
      var target = event.target;
      var button = target && target.closest ? target.closest('button') : null;
      if (button) {
        if (button.hasAttribute('popovertarget') || hydrated(button)) return;
        hold(button);
        event.stopImmediatePropagation();
        start();
        replay();
        return;
      }
      var link = target && target.closest ? target.closest('a[href]') : null;
      if (!link || hydrated(link) || !isSameAppLink(link, event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      hold(link);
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
