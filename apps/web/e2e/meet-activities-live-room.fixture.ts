import { expect, type Page, test } from '@playwright/test';
import { arena } from '../../../packages/realtime/src/meet/room-quiz-arena.fixtures';
import {
  arenaBoard,
  createLiveRoom,
  type Person,
} from './meet-live-room-harness';

// One host and two or three signed-in participants in separate browser
// contexts, against the production fixture bundle
// (packages/meet-core/fixtures/meet-activities). Every read and action runs
// through the real room-service reducer with 250 ms of network delay.
//   MEET_ACTIVITIES_FIXTURE_URL=http://127.0.0.1:<port> \
//     bunx playwright test -c apps/web/playwright.meet-activities.config.ts \
//     meet-activities-live-room

const ALL_ANSWER = { answerMode: 'all_answer', playMode: 'individual' };
const BUZZ_IN = { answerMode: 'buzz_in', playMode: 'individual' };
const QUESTION = /Algebra question 1/;

/**
 * Holds this person's actions at the network until released, so a test can
 * show what their screen draws before the room answers. The hold stays
 * routed after release and passes every request on: unrouting it while a
 * held action resumes would hand that request to the room twice.
 */
async function holdActions(page: Page) {
  let release = () => {};
  const gate = new Promise<void>((done) => {
    release = done;
  });
  await page.route('**/api/meet-call/**', async (route) => {
    if (route.request().method() !== 'GET') await gate;
    await route.fallback();
  });
  return async () => release();
}

const tile = (page: Page, points = 100, category = 'Algebra') =>
  page.getByRole('button', { name: `${category}, ${points} points` });
const status = (person: Person) =>
  person.page.getByTestId('quiz-arena-answer-status').first();
const option = (person: Person, label: string) =>
  person.page
    .locator('[data-testid="live-room-scene"] article')
    .first()
    .getByRole('button', { name: new RegExp(label) });

test('a host opens a tile at once and every participant answers, then sees the reveal', async ({
  browser,
}) => {
  const room = createLiveRoom(3);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: ALL_ANSWER });
  const host = await room.join(browser, 0);
  const one = await room.join(browser, 1);
  const two = await room.join(browser, 2);
  await expect(tile(host.page)).toBeEnabled();
  await expect(status(one)).toHaveAttribute('data-status', 'waiting_host');

  // The tile opens on the host's screen while the room has not answered yet.
  const releasePick = await holdActions(host.page);
  const started = Date.now();
  await tile(host.page).click();
  await expect(host.page.getByText(QUESTION)).toBeVisible();
  const openMs = Date.now() - started;
  test
    .info()
    .annotations.push({ type: 'tile-open-ms', description: `${openMs}` });
  // The pick is still held at the page: the room has not seen it.
  expect(room.posts).toEqual([]);
  expect(arena(room.state).phase).toBe('board');
  await releasePick();
  await expect
    .poll(() => room.posts.filter(({ action }) => action === 'pickTile'))
    .toEqual([{ n: 0, action: 'pickTile' }]);
  await expect.poll(() => arena(room.state).phase).toBe('question');

  // The host's view focuses on the question: the board folds away.
  await expect(
    host.page.getByRole('button', { name: /Quiz board/ })
  ).toHaveAttribute('aria-expanded', 'false');
  await expect(host.page.getByRole('button', { name: 'Reveal' })).toBeVisible();

  for (const person of [one, two]) {
    await expect(person.page.getByText(QUESTION)).toBeVisible();
    await expect(status(person)).toHaveAttribute('data-status', 'answer_now');
  }

  // A pick shows as the player's own while the room has not answered yet.
  const releaseAnswer = await holdActions(one.page);
  await option(one, 'Option B').click();
  await expect(option(one, 'Option B')).toHaveAttribute('aria-pressed', 'true');
  await expect(option(one, 'Option B')).toContainText('Your pick');
  await expect(status(one)).toHaveAttribute('data-status', 'answered');
  // The answer is still held at the page: the room has not seen it.
  expect(room.posts.filter(({ action }) => action === 'answer')).toEqual([]);
  expect(
    arena(room.state).tiles.find(({ status }) => status === 'active')
      ?.submissions
  ).toEqual([]);
  await releaseAnswer();
  await expect
    .poll(
      () =>
        arena(room.state).tiles.find(({ status }) => status === 'active')
          ?.submissions.length
    )
    .toBe(1);
  await option(two, 'Option C').click();
  await expect(status(two)).toHaveAttribute('data-status', 'answered');

  // Answers reach the host on its next read (10 s while the panel is open).
  await expect(host.page.getByText('2 / 3 answered')).toBeVisible({
    timeout: 12_000,
  });
  await host.page.getByRole('button', { name: 'Reveal' }).click();
  await expect(one.page.getByText(/Correct · \+100/)).toBeVisible();
  await expect(two.page.getByText(/Not this time/)).toBeVisible();

  // Resolved: the host's board and leaderboard are back in full.
  await expect(tile(host.page, 200)).toBeEnabled();
  await expect(
    host.page.getByRole('region', { name: 'Leaderboard' })
  ).toBeVisible();
  expect(
    room.posts.filter(({ n }) => n === 0).map(({ action }) => action)
  ).toEqual(['pickTile', 'revealTile']);
});

test('a participant who missed the tile push catches up on reconnect and can answer', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: ALL_ANSWER });
  const host = await room.join(browser, 0);
  const one = await room.join(browser, 1);
  await expect(status(one)).toHaveAttribute('data-status', 'waiting_host');

  // The socket drops while the host opens a tile.
  one.reachable = false;
  await tile(host.page).click();
  await expect(host.page.getByText(QUESTION)).toBeVisible();
  await one.page.waitForTimeout(800);
  await expect(status(one)).toHaveAttribute('data-status', 'waiting_host');

  one.reachable = true;
  await room.reconnect(one);
  await expect(one.page.getByText(QUESTION)).toBeVisible({ timeout: 2000 });
  await option(one, 'Option B').click();
  await expect(status(one)).toHaveAttribute('data-status', 'answered');
});

test('buzz-in players are told to buzz first, then see their place in line', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: BUZZ_IN });
  const host = await room.join(browser, 0);
  const one = await room.join(browser, 1);
  const two = await room.join(browser, 2);
  await tile(host.page).click();
  await expect(status(one)).toHaveAttribute('data-status', 'buzz_in');
  await one.page.getByRole('button', { name: /BUZZ/ }).click();
  await expect(status(one)).toHaveAttribute('data-status', 'your_turn');
  await two.page.getByRole('button', { name: /BUZZ/ }).click();
  await expect(status(two)).toHaveAttribute('data-status', 'buzz_waiting');
  await expect(status(two)).toContainText('behind 1 player');
  await option(one, 'Option B').click();
  await expect(status(one)).toHaveAttribute('data-status', 'buzz_done');
});

test('the host previews the live participant view without being able to act', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: ALL_ANSWER });
  const host = await room.join(browser, 0);
  await tile(host.page).click();
  await host.page.getByRole('button', { name: 'Preview' }).click();
  const preview = host.page.getByTestId('participant-preview-body');
  await expect(preview.getByText(QUESTION)).toBeVisible();
  await expect(preview.getByText('Results hidden until reveal')).toBeVisible();
  await expect(preview.getByTestId('quiz-arena-answer-status')).toHaveAttribute(
    'data-status',
    'answer_now'
  );
  const before = room.posts.length;
  // A real pointer click on the option: inert content must swallow it.
  const option = preview.getByRole('button', { name: /Option B/ });
  await option.scrollIntoViewIfNeeded();
  const box = await option.boundingBox();
  expect(box).not.toBeNull();
  const viewport = host.page.viewportSize();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
  await host.page.mouse.click(
    box!.x + box!.width / 2,
    box!.y + box!.height / 2
  );
  await host.page.waitForTimeout(400);
  expect(room.posts.slice(before)).toEqual([]);
  expect(await preview.evaluate((node) => node.hasAttribute('inert'))).toBe(
    true
  );
});

test('a buzz-in preview leaves the host page keyboard alone', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: BUZZ_IN });
  const host = await room.join(browser, 0);
  await tile(host.page).click();
  await host.page.getByRole('button', { name: 'Preview' }).click();
  const preview = host.page.getByTestId('participant-preview-body');
  await expect(preview.getByTestId('quiz-arena-answer-status')).toHaveAttribute(
    'data-status',
    'buzz_in'
  );
  // Registered after the panel's listeners, so it sees what they did to Space.
  await host.page.evaluate(() => {
    const seen = ((
      window as unknown as { __spaceSeen: boolean[] }
    ).__spaceSeen = []);
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Space') seen.push(event.defaultPrevented);
    });
  });
  // Space on a non-interactive target: the shortcut skips buttons and
  // fields, so focus must leave the Preview toggle for this to mean anything.
  await host.page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  expect(await host.page.evaluate(() => document.activeElement?.tagName)).toBe(
    'BODY'
  );
  const before = room.posts.length;
  await host.page.keyboard.press('Space');
  await host.page.waitForTimeout(400);
  expect(
    await host.page.evaluate(
      () => (window as unknown as { __spaceSeen: boolean[] }).__spaceSeen
    )
  ).toEqual([false]);
  expect(room.posts.slice(before)).toEqual([]);
  await expect(
    host.page.getByRole('button', { name: 'Hide preview' })
  ).toHaveAttribute('aria-expanded', 'true');
});

test('poll votes land and results reach the room when the host shows them', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  const { pollId } = room.seed({
    action: 'poll.create',
    anonymous: false,
    definition: {
      type: 'single_choice',
      question: 'Which AI model is your favorite?',
      options: ['Model A', 'Model B', 'Model C'],
    },
  }) as { pollId: string };
  room.seed({ action: 'poll.launch', pollId });
  const host = await room.join(browser, 0, { tool: 'polls' });
  const one = await room.join(browser, 1, { tool: 'polls' });
  const two = await room.join(browser, 2, { tool: 'polls' });

  await host.page.getByRole('button', { name: 'Preview' }).click();
  const preview = host.page.getByTestId('participant-preview-body');
  await expect(
    preview.getByRole('heading', { name: 'Which AI model is your favorite?' })
  ).toBeVisible();

  for (const [person, label] of [
    [one, 'Model B'],
    [two, 'Model C'],
  ] as const) {
    await person.page.getByRole('radio', { name: label }).click();
    await person.page.getByRole('button', { name: 'Submit response' }).click();
    await expect(
      person.page
        .getByText('Your response was recorded.')
        .or(person.page.getByRole('status').filter({ hasText: label }))
        .first()
    ).toBeVisible();
  }
  await expect(one.page.getByText('Results hidden')).toBeVisible();

  await host.page.getByRole('button', { name: 'Show results to room' }).click();
  await expect(preview.getByText('Results hidden')).toHaveCount(0);
  for (const person of [one, two])
    await expect(person.page.getByText('Results hidden')).toHaveCount(0);
  // The option row and its result row.
  await expect(preview.getByText('Model C')).toHaveCount(2);
});
