import { rename, writeFile } from 'node:fs/promises';
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  test,
} from '@playwright/test';

/**
 * Join now never looks clickable while it is inert, and a press shows
 * feedback at once.
 *
 * Runs against a deployed Meet with a `ttr qa session` storage state:
 *   MEET_LIVE_BASE_URL      e.g. https://tuturuuu.com/meet
 *   MEET_LIVE_WORKSPACE_ID  the QA run's workspace (UUID)
 *   MEET_LIVE_HOST_STATE    --role admin session (creates and joins the meeting)
 *   MEET_LIVE_FEEDBACK_MS   optional click-to-feedback budget, default 100
 *
 * Repeat with `--repeat-each N` for percentiles; each run starts its own
 * meeting, ends it for everyone afterwards, and records its timings as
 * annotations.
 *
 * Supabase rotates the refresh token whenever a request refreshes the
 * session, and refuses an already-rotated token once its short reuse window
 * has passed. Every browser context therefore starts from the session the
 * previous one ended with, as one real browser would, instead of replaying
 * the saved file; replaying it signs later contexts out and the token route
 * answers 401. The latest session is also written back to the file.
 */
const BASE = process.env.MEET_LIVE_BASE_URL?.replace(/\/+$/u, '');
const HOST_STATE = process.env.MEET_LIVE_HOST_STATE;
const WORKSPACE = process.env.MEET_LIVE_WORKSPACE_ID;
const FEEDBACK_BUDGET_MS = Number(process.env.MEET_LIVE_FEEDBACK_MS ?? 100);

type SessionState = Awaited<ReturnType<BrowserContext['storageState']>>;
let hostSession: string | SessionState | undefined = HOST_STATE;

/** A fresh context (cold cache) that carries the latest rotated session. */
function hostContext(browser: Browser) {
  return browser.newContext({ storageState: hostSession });
}

/**
 * Replaces MEET_LIVE_HOST_STATE in one step with an owner-only file, so an
 * interrupted run leaves the previous session intact. A failed write is
 * reported by its error code only; the file holds session cookies.
 */
async function saveHostSession(state: SessionState) {
  if (!HOST_STATE) return;
  const pending = `${HOST_STATE}.${process.pid}.tmp`;
  try {
    await writeFile(pending, JSON.stringify(state), { mode: 0o600 });
    await rename(pending, HOST_STATE);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
    console.warn(`MEET_LIVE_HOST_STATE was not updated (${code})`);
  }
}

/**
 * Keeps the context's final session for the next context and saves it for
 * later runs. If the context or browser already went away, the previous
 * session stays and the failure that caused it stays the reported one.
 */
async function closeKeepingSession(context: BrowserContext) {
  try {
    hostSession = await context.storageState();
    await saveHostSession(hostSession);
  } catch {
    // Reading the session failed; keep the previous one.
  } finally {
    await context.close();
  }
}

test.skip(
  !BASE || !WORKSPACE || !HOST_STATE,
  'needs MEET_LIVE_BASE_URL, MEET_LIVE_WORKSPACE_ID and MEET_LIVE_HOST_STATE'
);

const ROOM = /\/r\/[0-9a-z-]+(?:\?[^#]*)?$/iu;
const JOIN = /^Join now$/u;

/** A new instant meeting, so no earlier run's device is still in the room. */
async function createRoom(browser: Browser) {
  const context = await hostContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(`${BASE}/${WORKSPACE}/meetings`);
    // Clickable only once hydrated; an earlier press would be dropped.
    await page.getByRole('button', { name: /^New meeting$/u }).click();
    await page.waitForURL(ROOM);
    return page.url();
  } finally {
    await closeKeepingSession(context);
  }
}

/** The server-rendered Join button, before any script runs. */
function serverJoinButton(html: string) {
  const buttons = html.match(
    /<button\b[^>]*>(?:(?!<\/button>).)*<\/button>/gsu
  );
  return buttons?.find((button) => button.includes('Join now')) ?? '';
}

/**
 * Records, in page time, the press on Join now and the first frame after it
 * where the button is busy, disabled or gone.
 */
async function watchFeedback(page: Page) {
  await page.evaluate(() => {
    const state = { clickAt: -1, feedbackAt: -1 };
    (window as unknown as { __joinFeedback: typeof state }).__joinFeedback =
      state;
    const join = () =>
      [...document.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Join now')
      );
    document.addEventListener(
      'click',
      (event) => {
        if (state.clickAt < 0 && join()?.contains(event.target as Node))
          state.clickAt = event.timeStamp;
      },
      true
    );
    const frame = () => {
      if (state.clickAt >= 0) {
        const button = join();
        if (
          !button ||
          button.disabled ||
          button.getAttribute('aria-busy') === 'true'
        ) {
          state.feedbackAt = performance.now();
          return;
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

test('Join now is busy until hydrated and answers a press at once', async ({
  browser,
}, info) => {
  const roomUrl = await createRoom(browser);
  const context = await hostContext(browser);
  try {
    await joinOnce(context.newPage(), roomUrl, info);
  } finally {
    await closeKeepingSession(context);
  }
});

async function joinOnce(
  opening: Promise<Page>,
  roomUrl: string,
  info: { annotations: { type: string; description?: string }[] }
) {
  const page = await opening;

  // The server HTML must not offer an inert Join button.
  const response = await page.request.get(roomUrl);
  expect(response.ok()).toBe(true);
  const served = serverJoinButton(await response.text());
  expect(served, 'server HTML has no Join now button').not.toBe('');
  expect(served).toMatch(/\bdisabled(?:=""|(?=[\s>]))/u);
  expect(served).toMatch(/aria-busy="true"/u);
  expect(served).toMatch(/data-hydrated="false"/u);

  const started = Date.now();
  await page.goto(roomUrl, { waitUntil: 'commit' });
  const join = page.getByRole('button', { name: JOIN });
  await expect(join).toHaveAttribute('data-hydrated', 'true', {
    timeout: 60_000,
  });
  await expect(join).toBeEnabled();
  await expect(join).toHaveAttribute('aria-busy', 'false');
  const readyMs = Date.now() - started;

  await watchFeedback(page);
  const clicked = Date.now();
  await join.click();
  const feedback = await page
    .waitForFunction(
      () => {
        const state = (
          window as unknown as {
            __joinFeedback: { clickAt: number; feedbackAt: number };
          }
        ).__joinFeedback;
        // An object, so an instant (0 ms) answer still resolves the wait.
        return state.feedbackAt >= 0 && state.clickAt >= 0
          ? { ms: state.feedbackAt - state.clickAt }
          : null;
      },
      null,
      { timeout: 5_000 }
    )
    .then(async (handle) => {
      const value = await handle.jsonValue();
      if (!value) throw new Error('no Join feedback was recorded');
      return value.ms;
    });

  const leave = page.getByRole('button', { name: /^Leave call$/u }).first();
  await expect(leave).toBeVisible({ timeout: 60_000 });
  const inCallMs = Date.now() - clicked;

  // End the meeting so the room releases this device cleanly.
  await leave.click();
  await page.getByRole('button', { name: /^End for everyone$/u }).click();
  await expect(page.getByText('This meeting has ended')).toBeVisible({
    timeout: 30_000,
  });

  info.annotations.push(
    { type: 'join-ready-ms', description: String(readyMs) },
    { type: 'click-feedback-ms', description: String(Math.round(feedback)) },
    { type: 'click-to-in-call-ms', description: String(inCallMs) }
  );
  expect(feedback).toBeLessThan(FEEDBACK_BUDGET_MS);
}
