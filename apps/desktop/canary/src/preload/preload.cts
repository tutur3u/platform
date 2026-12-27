const { contextBridge, ipcRenderer, webFrame } =
  require('electron') as typeof import('electron');

/** Lets the web app recognise the desktop shell. It exposes no capability. */
contextBridge.exposeInMainWorld(
  'tuturuuuDesktop',
  Object.freeze({
    channel: 'nightly',
    platform: process.platform,
    browserOAuth: false,
  })
);

const BESIDE = 'data-desktop-shell';
/** What the app draws beside this page. The web apps use it for looks only. */
let beside: unknown = ipcRenderer.sendSync('page:beside', location.href);

/** Marks the document again if the page has cleared or replaced it. */
function markDocument(): void {
  const root = document.documentElement;
  if (!root) return;
  documentChanges.observe(root, { attributeFilter: [BESIDE] });
  if (typeof beside !== 'string' || !beside) root.removeAttribute(BESIDE);
  else if (root.getAttribute(BESIDE) !== beside)
    root.setAttribute(BESIDE, beside);
}
const documentChanges = new MutationObserver(markDocument);
documentChanges.observe(document, { childList: true });
markDocument();

/**
 * The sidebar names the library and changes it, so the page needs no switcher
 * of its own. If the website calls it something else, it simply stays.
 */
webFrame.insertCSS(
  `:root[${BESIDE}~='library'] [data-sidebar-workspace-select] { display: none !important; }`
);

ipcRenderer.on('page:beside', (_event, value: unknown) => {
  beside = value;
  markDocument();
});

/** A page that somebody sees may renew the sign-in, so the app waits for it. */
function tellSeen(): void {
  const isSeen = document.visibilityState === 'visible';
  ipcRenderer.send('page:seen', isSeen && location.protocol === 'https:');
}
document.addEventListener('visibilitychange', tellSeen);
tellSeen();

const FIRST_PAINT = 'first-contentful-paint';
/** The first picture is often half a page: wait until it stops changing. */
const QUIET_MS = 150;
const QUIET_LIMIT_MS = 1_500;
/** Loaded before anyone asked for it. */
const ahead = document.visibilityState === 'hidden';

/**
 * Runs in the page itself, before its own scripts, and so uses nothing from
 * outside. React shows what the server sends in a drawing callback, and a
 * hidden page gets none: it would stay empty and start its work only after the
 * click. Until it is first seen, a timer calls back instead, no faster than a
 * screen does. Chromium soon lets timers of a hidden page run only about once a
 * second, so no animation costs much.
 */
function finishWhileHidden(): void {
  const { cancelAnimationFrame: cancel, requestAnimationFrame: draw } = window;
  let unseen = true;
  const seen = () => {
    if (document.visibilityState === 'hidden') return;
    unseen = false;
    document.removeEventListener('visibilitychange', seen);
  };
  document.addEventListener('visibilitychange', seen);
  // Below zero, so no number of a real callback is ever taken for a timer.
  window.requestAnimationFrame = (run) =>
    unseen
      ? -Number(setTimeout(() => run(performance.now()), 16))
      : draw.call(window, run);
  window.cancelAnimationFrame = (id) =>
    id < 0 ? clearTimeout(-id) : cancel.call(window, id);
}
if (ahead) contextBridge.executeInMainWorld({ func: finishWhileHidden });

/** The page colour as red, green and blue, whatever notation the page uses. */
function pageColour(): number[] | null {
  const context = document.createElement('canvas').getContext('2d');
  if (!context || !document.body) return null;
  context.fillStyle = getComputedStyle(document.body).backgroundColor;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(
    0,
    0,
    1,
    1
  ).data;
  return alpha === 255 ? [red, green, blue] : null;
}

/** Tells the window that this page has something to show. */
function reportDrawn(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => ipcRenderer.send('page:drawn', pageColour()))
  );
}

function whenQuiet(done: () => void): void {
  const finish = () => {
    clearTimeout(quiet);
    clearTimeout(limit);
    changes.disconnect();
    done();
  };
  let quiet = setTimeout(finish, QUIET_MS);
  const limit = setTimeout(finish, QUIET_LIMIT_MS);
  const changes = new MutationObserver(() => {
    clearTimeout(quiet);
    quiet = setTimeout(finish, QUIET_MS);
  });
  changes.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  });
}

new PerformanceObserver((list, observer) => {
  if (!list.getEntriesByName(FIRST_PAINT).length) return;
  observer.disconnect();
  const [load] = performance.getEntriesByType(
    'navigation'
  ) as PerformanceNavigationTiming[];
  const ready = load?.domContentLoadedEventEnd;
  // A page loaded ahead is complete by now; only its picture was missing.
  if (ahead && ready && performance.now() - ready > QUIET_LIMIT_MS)
    reportDrawn();
  else whenQuiet(reportDrawn);
}).observe({ type: 'paint', buffered: true });

/** Answers once a page that comes back to the front has drawn a new frame. */
ipcRenderer.on('page:show', () =>
  requestAnimationFrame(() => ipcRenderer.send('page:shown', pageColour()))
);

/** Says that this page is not too busy to be asked about unsaved text. */
ipcRenderer.on('page:answer', () => ipcRenderer.send('page:answering'));

let bar: HTMLElement | null = null;

/** A thin line at the top while the next app loads behind this one. */
ipcRenderer.on('page:waiting', (_event, waiting: unknown) => {
  bar?.remove();
  bar = null;
  if (waiting !== true) return;
  bar = document.createElement('div');
  bar.setAttribute('role', 'progressbar');
  Object.assign(bar.style, {
    position: 'fixed',
    inset: '0 0 auto 0',
    height: '2px',
    zIndex: '2147483647',
    pointerEvents: 'none',
    background: '#4a90e2',
    transformOrigin: 'left',
  });
  document.documentElement.append(bar);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  bar.animate(
    still
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ transform: 'scaleX(0)' }, { transform: 'scaleX(0.9)' }],
    {
      duration: still ? 200 : 4_000,
      delay: 150,
      easing: 'cubic-bezier(0.1, 0.7, 0.2, 1)',
      fill: 'both',
    }
  );
});
