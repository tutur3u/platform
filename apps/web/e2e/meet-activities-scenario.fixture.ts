import { expect, test } from '@playwright/test';
import { createLiveRoom } from './meet-live-room-harness';

// Scenario practice in a dedicated scenario room: one host and one signed-in
// participant in separate browser contexts, against the production fixture
// bundle (packages/meet-core/fixtures/meet-activities). Commands run through
// the real live-activities reducer; the locked card is served the way the
// scenario route answers a host and refuses everyone else.
//   MEET_ACTIVITIES_FIXTURE_URL=http://127.0.0.1:<port> \
//     bunx playwright test -c apps/web/playwright.meet-activities.config.ts \
//     meet-activities-scenario

const PRIVATE_MARKERS = [
  'SENTINEL_PRIVATE_INSTRUCTIONS_9182',
  'SENTINEL_PRIVATE_ROLE_BRIEF_7364',
  'SENTINEL_PRIVATE_RUBRIC_5521',
  'SENTINEL_PRIVATE_REFERENCE_4410',
];
const BRIEFING = 'Agree on a delivery date before the quarter closes.';
/** The locked card with private fields a careless server might add. */
const lockedCard = {
  revision: 2,
  title: 'Supplier negotiation',
  category: null,
  briefing: BRIEFING,
  roles: [
    { name: 'Buyer', controller: 'human', brief: PRIVATE_MARKERS[1] },
    { name: 'Supplier lead', controller: 'ai', brief: PRIVATE_MARKERS[1] },
  ],
  instructions: PRIVATE_MARKERS[0],
  rubric: PRIVATE_MARKERS[2],
  parley_references: [PRIVATE_MARKERS[3]],
};
const parleyOf = (state: unknown) =>
  (
    state as {
      liveActivities?: {
        parley?: {
          scenario: { title: string } | null;
          scenarioId: string | null;
          phase?: string;
          source?: string;
          claims: unknown[];
        };
      };
    }
  ).liveActivities?.parley;

test('a host shows the session briefing, moves its phases, a participant takes a role, and a late hide is refused', async ({
  browser,
}) => {
  const room = createLiveRoom(1, { parley: true, scenarioCard: lockedCard });
  const host = await room.join(browser, 0, {
    tool: 'parley',
    scenario: 'dedicated',
  });
  const one = await room.join(browser, 1, {
    tool: 'parley',
    scenario: 'dedicated',
  });
  await expect(
    one.page.getByText('The host has not presented a scenario yet.')
  ).toBeVisible();

  // The host presents the server's locked card; only public fields travel.
  await host.page.getByRole('button', { name: 'Show briefing' }).click();
  await expect(one.page.getByText(BRIEFING)).toBeVisible();
  await expect(one.page.getByText('Session scenario')).toBeVisible();
  expect(parleyOf(room.state)).toMatchObject({
    source: 'session',
    phase: 'briefing',
  });

  // Phases move for everyone; only the host gets the control.
  await host.page.getByRole('radio', { name: 'Roleplay' }).click();
  await expect.poll(() => parleyOf(room.state)?.phase).toBe('live');
  await expect(one.page.getByText('Roleplay')).toBeVisible();
  await expect(one.page.getByRole('radio', { name: 'Debrief' })).toHaveCount(0);

  await one.page.getByRole('button', { name: 'Take the role Buyer' }).click();
  await expect.poll(() => parleyOf(room.state)?.claims.length).toBe(1);
  await expect(
    one.page.getByRole('button', { name: 'Leave the role Buyer' })
  ).toBeVisible();

  // The room moves on while the host's screen still shows the first card:
  // hiding that card is refused instead of clearing the new one.
  host.reachable = false;
  room.activityCommand(0, {
    kind: 'parley.present',
    scenario: {
      title: 'Difficult feedback',
      category: 'Coaching',
      briefing: 'Give feedback on a missed deadline.',
      roles: [],
    },
  });
  host.reachable = true;
  const current = parleyOf(room.state)?.scenarioId;
  await host.page.getByRole('button', { name: 'End the scenario' }).click();
  await expect(
    host.page.getByText(
      'The scenario changed. Check the roles on screen and try again.'
    )
  ).toBeVisible();
  expect(parleyOf(room.state)).toMatchObject({
    scenarioId: current,
    scenario: { title: 'Difficult feedback' },
  });

  // Nothing private reached the room, the socket or either screen.
  const surfaces = [
    JSON.stringify(room.state),
    ...room.wire,
    await host.page.content(),
    await one.page.content(),
  ].join('\n');
  for (const marker of PRIVATE_MARKERS) expect(surfaces).not.toContain(marker);
});
