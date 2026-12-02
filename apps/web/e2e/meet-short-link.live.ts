import { expect, type Page, test } from '@playwright/test';
import { decodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';

/**
 * A shared meeting link opens the room lobby, never the details page.
 *
 * Runs against a deployed Meet with `ttr qa session` storage states:
 *   MEET_LIVE_BASE_URL      e.g. https://tuturuuu.com/meet
 *   MEET_LIVE_WORKSPACE_ID  the QA run's shared workspace (UUID)
 *   MEET_LIVE_HOST_STATE    --role admin session (creates the meeting)
 *   MEET_LIVE_MEMBER_STATE  --role member session in the same QA run (not host)
 *
 * Each journey opens the canonical meeting link for a meeting the host creates
 * here, in the workspace both sessions share. That is the exact destination a ttr.gg short link redirects to; the
 * shortener's own redirect is covered by apps/shortener's redirect tests.
 */
const BASE = process.env.MEET_LIVE_BASE_URL?.replace(/\/+$/u, '');
const HOST_STATE = process.env.MEET_LIVE_HOST_STATE;
const MEMBER_STATE = process.env.MEET_LIVE_MEMBER_STATE;
const WORKSPACE = process.env.MEET_LIVE_WORKSPACE_ID;

test.skip(
  !BASE || !WORKSPACE || !HOST_STATE || !MEMBER_STATE,
  'needs MEET_LIVE_BASE_URL, MEET_LIVE_WORKSPACE_ID, MEET_LIVE_HOST_STATE and MEET_LIVE_MEMBER_STATE'
);

// The room page, with the query an instant meeting opens it with.
const ROOM = /\/r\/[0-9a-z-]+(?:\?[^#]*)?$/iu;
/** An app-relative room path: optional locale, `/r/<code>`, nothing else. */
const ROOM_PATH = /^(?:\/(?:en|vi))?\/r\/[0-9a-z-]+$/u;
let meetingLink = '';
let roomPath = '';
/** The room URL as the host's browser reached it. */
let roomUrl = '';

/**
 * Where a signed-out visitor continues: the room page itself, or the room
 * Meet's sign-in returns to (`/login` → returnUrl at Meet's `/verify-token`
 * → nextUrl). Every hop is checked against the configured Meet origin and
 * mount, so a broken callback cannot still resolve to the room.
 */
function continueAt(observed: URL): URL {
  if (ROOM.test(observed.pathname)) return observed;
  const meet = new URL(`${BASE}/`);
  const mount = meet.pathname.replace(/\/$/u, '');
  expect(observed.origin).toBe(meet.origin);
  expect(observed.pathname).toBe('/login');
  const returnUrl = observed.searchParams.get('returnUrl');
  expect(returnUrl, `no sign-in return target in ${observed}`).toBeTruthy();
  const verify = new URL(returnUrl ?? '');
  expect(verify.origin).toBe(meet.origin);
  expect(verify.pathname).toBe(`${mount}/verify-token`);
  // Exactly an app-relative room path. Control characters and backslashes,
  // which URL parsing would drop or turn into slashes, fail the match too.
  const next = verify.searchParams.get('nextUrl') ?? '';
  expect(next).toMatch(ROOM_PATH);
  return new URL(`${mount}${next}`, meet.origin);
}

async function expectLobby(page: Page) {
  await expect(page).toHaveURL(ROOM);
  await expect(
    page.getByRole('button', { name: /Join now|Ask to join/u })
  ).toBeVisible();
  await expect(page.getByText('Setting up your meeting')).toHaveCount(0);
  await expect(page.getByText(/old meeting recorder is retired/iu)).toHaveCount(
    0
  );
}

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ storageState: HOST_STATE });
  const page = await context.newPage();
  await page.goto(`${BASE}/${WORKSPACE}/meetings`);
  await page.getByRole('button', { name: /^New meeting$/u }).click();
  await page.waitForURL(ROOM);
  roomUrl = page.url();
  roomPath = new URL(roomUrl).pathname;
  const meetingId = decodeRoomCode(roomPath.split('/r/')[1] ?? '');
  expect(meetingId).toBeTruthy();
  // The canonical meeting link, which is also what a short link stores.
  meetingLink = `${BASE}/${WORKSPACE}/meetings/${meetingId}`;
  // In-app Details links keep the details page.
  await page.goto(`${meetingLink}?view=details`);
  await expect(page).toHaveURL(/\?view=details$/u);
  await context.close();
});

test('the host lands in the lobby', async ({ browser }) => {
  const context = await browser.newContext({ storageState: HOST_STATE });
  const page = await context.newPage();
  await page.goto(meetingLink);
  await expectLobby(page);
  expect(new URL(page.url()).pathname).toBe(roomPath);
  await context.close();
});

test('a signed-in workspace member who is not the host lands in the lobby', async ({
  browser,
}) => {
  const context = await browser.newContext({ storageState: MEMBER_STATE });
  const page = await context.newPage();
  await page.goto(meetingLink);
  await expectLobby(page);
  await context.close();
});

test('a signed-out visitor signs in and lands in the lobby', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const response = await page.goto(meetingLink);
  // The room route owns sign-in and guest entry: the visitor sees its invite
  // page or a sign-in that returns to it, never the details page or an error.
  expect(response?.ok(), `status ${response?.status()}`).toBe(true);
  await expect(
    page
      .getByRole('button', { name: /Ask to join|Sign in/u })
      .or(page.getByRole('link', { name: /Sign in/u }))
      .first()
  ).toBeVisible();
  const target = continueAt(new URL(page.url()));
  expect(target.origin).toBe(new URL(roomUrl).origin);
  expect(target.pathname).toBe(roomPath);
  // Signing in is simulated by loading the member's session, then resuming
  // where the visitor's own page leads.
  const member = await browser.newContext({ storageState: MEMBER_STATE });
  await context.addCookies(await member.cookies());
  await member.close();
  await page.goto(target.toString());
  await expectLobby(page);
  await context.close();
});
