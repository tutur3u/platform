import { expect, test } from '@playwright/test';
import { createLiveRoom, type Person } from './meet-live-room-harness';

// One host and two participants in separate browser contexts, against the
// production fixture bundle (packages/meet-core/fixtures/meet-activities).
// Socket frames run through the real live-activities reducer; the Mira
// analysis runs the real room read and settlement with the model mocked.
//   MEET_ACTIVITIES_FIXTURE_URL=http://127.0.0.1:<port> \
//     bunx playwright test -c apps/web/playwright.meet-activities.config.ts \
//     meet-activities-assessment

const ITEMS = [
  {
    prompt: 'Which gas do plants take in?',
    kind: 'choice',
    options: ['Oxygen', 'Carbon dioxide', 'Nitrogen'],
    answer: 1,
  },
  { prompt: 'Explain photosynthesis in one sentence.', kind: 'long' },
];

const panel = (person: Person) => person.page.getByTestId('live-room-scene');
const analysis = (person: Person) =>
  person.page.getByTestId('assessment-analysis');

async function answer(person: Person, choice: string, text: string) {
  const scene = panel(person);
  await scene.getByRole('radio', { name: choice }).click();
  await scene.getByRole('textbox', { name: 'Your answer' }).fill(text);
  await scene.getByRole('button', { name: 'Submit' }).click();
  await expect(scene.getByText('Submitted')).toHaveCount(2);
}

test('participants answer, the host previews their view and reads Mira’s analysis', async ({
  browser,
}) => {
  const room = createLiveRoom(2, { hostPresent: true });
  // Player 1 has Mira on in this room; player 2 has it off.
  room.miraOn([1]);
  const host = await room.join(browser, 0, { tool: 'assessment' });
  const one = await room.join(browser, 1, { tool: 'assessment' });
  const two = await room.join(browser, 2, { tool: 'assessment' });
  await expect(
    panel(one).getByText('The host has not opened an assessment yet.')
  ).toBeVisible();

  room.activityCommand(0, { kind: 'assessment.set', items: ITEMS });
  await panel(host).getByRole('button', { name: 'Open for answers' }).click();
  await expect(panel(one).getByText(ITEMS[0]!.prompt)).toBeVisible();

  // Before anyone answers, analysis is offered but has nothing to read.
  await expect(analysis(host)).toContainText(
    'No answers yet. Mira can analyze them once people answer.'
  );
  await expect(
    analysis(host).getByRole('button', { name: 'Analyze with Mira' })
  ).toBeDisabled();

  // The host's participant preview is the participant screen, read-only.
  await host.page.getByRole('button', { name: 'Preview' }).click();
  const preview = host.page.getByTestId('participant-preview-body');
  await expect(preview.getByText(ITEMS[0]!.prompt)).toBeVisible();
  expect(
    await preview.evaluate((element) => element.hasAttribute('inert'))
  ).toBe(true);

  await answer(one, 'Carbon dioxide', 'Light becomes sugar in leaves.');
  await answer(two, 'Oxygen', 'Plants breathe in oxygen like we do.');
  await expect(panel(host).getByText('2 answers').first()).toBeVisible();

  await analysis(host)
    .getByRole('button', { name: 'Analyze with Mira' })
    .click();
  await expect(analysis(host)).toContainText('Mocked reading of 2 questions.');
  const breakdown = analysis(host).getByRole('list', {
    name: 'Breakdown by question',
  });
  // One Mira-on vote is below the response threshold, so the difficulty is
  // the model's own rating rather than one measured from counts.
  await expect(breakdown.getByRole('listitem').first()).toContainText('Medium');
  await expect(analysis(host)).toContainText(
    'Mocked misconception from 1 written answers'
  );
  await expect(analysis(host)).toContainText('Mocked shared misconception');
  await expect(analysis(host)).toContainText('Mocked follow-up');
  await expect(analysis(host)).toContainText(
    "Fewer than 5 answers were left out because Mira wasn't on for the people who gave them when they answered."
  );
  await expect(
    analysis(host).getByRole('button', { name: 'Refresh analysis' })
  ).toBeVisible();

  // The model read no counts and only the Mira-on participant's written answer.
  expect(room.modelInputs).toHaveLength(1);
  const sent = JSON.stringify(room.modelInputs[0]);
  expect(sent).toContain('insufficient');
  expect(sent).not.toContain('"counts"');
  expect(sent).toContain('Light becomes sugar in leaves.');
  expect(sent).not.toContain('Plants breathe in oxygen');
  expect(sent).not.toMatch(/00000000-0000-4000-8000-00000000000[0-2]/);

  // Participants never see the analysis or the preview.
  for (const person of [one, two]) {
    await expect(analysis(person)).toHaveCount(0);
    await expect(
      person.page.getByTestId('participant-preview-body')
    ).toHaveCount(0);
  }
});
