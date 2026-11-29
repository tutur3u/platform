import { expect, test } from '@playwright/test';

const scenes = [
  { scene: 'presence', content: 'presence-live-activities' },
  { scene: 'private-apps', content: 'open-private-apps' },
  { scene: 'polish', content: 'open-settings-fixture' },
];

for (const { scene, content } of scenes) {
  test(`renders the ${scene} scene`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto(`/?scene=${scene}&locale=en&theme=dark&ui=sorbet`);
    await expect(page.getByTestId(content)).toBeVisible();
    expect(errors).toEqual([]);

    if (scene === 'presence') {
      await page.screenshot({ path: testInfo.outputPath('presence.png') });
    }
  });
}
