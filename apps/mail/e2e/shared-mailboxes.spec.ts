import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  buildSupabaseBrowserCookies,
  signInWithPassword,
} from './helpers/auth';
import { assertSafeMailE2EEnvironment } from './helpers/environment';
import { seedReceivedMessage } from './helpers/messages';

const OWNER = 'local@tuturuuu.com';
const MEMBER = 'user1@tuturuuu.com';
const PASSWORD = 'password123';

/** Set to a directory to keep layout evidence of each step. */
const SCREENSHOT_DIR = process.env.MAIL_E2E_SCREENSHOT_DIR;

const env = assertSafeMailE2EEnvironment();

async function openMailAs(browser: Browser, email: string) {
  const session = await signInWithPassword({
    email,
    password: PASSWORD,
    supabasePublishableKey: env.supabasePublishableKey,
    supabaseUrl: env.supabaseUrl,
  });
  const context = await browser.newContext({
    viewport: { height: 900, width: 1440 },
  });
  await context.addCookies(
    buildSupabaseBrowserCookies({
      mailUrl: env.mailUrl,
      session,
      supabaseUrl: env.supabaseUrl,
    })
  );
  const page = await context.newPage();
  await page.goto(`${env.mailUrl}/personal/inbox`, {
    waitUntil: 'domcontentloaded',
  });
  return { context, page };
}

/** Two painted frames, then the end of every animation that has one. */
const settled = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    await frame();
    await frame();
    await Promise.allSettled(
      document
        .getAnimations()
        .filter(({ effect }) =>
          Number.isFinite(Number(effect?.getComputedTiming().endTime))
        )
        .map(({ finished }) => finished)
    );
  });

/**
 * Resizing across the phone breakpoint can close an open menu, so `open`
 * brings it back for every picture and once more at the original size.
 */
async function capture(
  page: Page,
  name: string,
  open: () => Promise<void> = async () => {}
) {
  if (!SCREENSHOT_DIR) return;
  const viewport = page.viewportSize();
  for (const scheme of ['light', 'dark'] as const) {
    await page.evaluate((theme) => {
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(theme);
    }, scheme);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ height: width === 390 ? 844 : 900, width });
      await settled(page);
      await open();
      await settled(page);
      await page.screenshot({
        path: `${SCREENSHOT_DIR}/${name}-${width}-${scheme}.png`,
      });
    }
  }
  if (viewport) await page.setViewportSize(viewport);
  await settled(page);
  await open();
}

const accountTrigger = (page: Page) =>
  page.locator('[data-slot="account-trigger"]:visible').first();
const mailboxChoices = (page: Page) =>
  page.getByRole('group', { name: 'Switch mailbox' });

async function openSwitcher(page: Page) {
  if (!(await mailboxChoices(page).isVisible())) {
    await accountTrigger(page).click();
  }
  await expect(mailboxChoices(page)).toBeVisible();
}

test.describe('Shared mailbox management', () => {
  test.setTimeout(180_000);

  test('an owner creates a mailbox, manages a member, and the switcher follows access', async ({
    browser,
  }) => {
    const localPart = `e2e-${Date.now().toString(36)}`;
    const address = `${localPart}@tuturuuu.com`;
    const name = `E2E ${localPart}`;
    const owner = await openMailAs(browser, OWNER);
    const member = await openMailAs(browser, MEMBER);

    try {
      // Create from the account menu.
      await openSwitcher(owner.page);
      await expect(
        mailboxChoices(owner.page).getByRole('menuitemradio', {
          checked: true,
        })
      ).toContainText(OWNER);
      await capture(owner.page, 'switcher', () => openSwitcher(owner.page));
      await owner.page
        .getByRole('menuitem', { name: 'New shared mailbox' })
        .click();
      await owner.page.getByLabel('Address', { exact: true }).fill(localPart);
      await owner.page.getByLabel('Display name (optional)').fill(name);
      await owner.page.getByRole('button', { name: 'Create mailbox' }).click();
      await expect(owner.page.getByText(`Created ${address}`)).toBeVisible();

      // Add a person found by the picker, then change their role.
      await expect(accountTrigger(owner.page)).toContainText(name);
      await expect(owner.page).toHaveURL(/mailbox=/u);
      const members = new URL(owner.page.url());
      members.searchParams.set('mailSettings', 'open');
      members.searchParams.set('mailSettingsTab', 'members');
      const mailboxId = members.searchParams.get('mailbox') ?? '';
      await owner.page.goto(members.toString());
      const add = owner.page.getByRole('button', { name: 'Add member' });
      await expect(add).toBeDisabled();
      const candidate = owner.page
        .getByRole('option')
        .filter({ hasText: MEMBER })
        .first();
      const findMember = async () => {
        if (await candidate.isVisible()) return;
        const search = owner.page.getByPlaceholder('Search by name or email…');
        if (!(await search.isVisible())) {
          await owner.page.getByRole('combobox', { name: 'Person' }).click();
        }
        await search.fill(MEMBER);
        await expect(candidate).toBeVisible();
      };
      await findMember();
      await capture(owner.page, 'member-picker', findMember);
      await candidate.click();
      await add.click();
      await expect(owner.page.getByText('Member added')).toBeVisible();
      const roles = owner.page.getByRole('combobox', { name: /^Role for / });
      await expect(roles).toHaveCount(2);

      const memberRow = owner.page
        .getByText(MEMBER)
        .first()
        .locator(
          'xpath=ancestor::*[.//button[starts-with(@aria-label,"Remove ")]][1]'
        );
      await memberRow.getByRole('combobox').click();
      await owner.page.getByRole('option', { name: 'Read-only' }).click();
      await expect(memberRow.getByRole('combobox')).toHaveText('Read-only');
      await capture(owner.page, 'members');

      // The member now sees the mailbox; switching changes the identity, and
      // the choice survives a reload without a deep link.
      await member.page.reload({ waitUntil: 'domcontentloaded' });
      await openSwitcher(member.page);
      await expect(
        member.page.getByRole('menuitem', { name: 'New shared mailbox' })
      ).toHaveCount(0);
      await mailboxChoices(member.page)
        .getByRole('menuitemradio')
        .filter({ hasText: address })
        .click();
      await expect(accountTrigger(member.page)).toContainText(name);
      await expect(member.page).toHaveURL(/mailbox=/u);
      await member.page.goto(`${env.mailUrl}/personal/inbox`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(accountTrigger(member.page)).toContainText(name);

      // Being in the mailbox grants no power over its membership: the server
      // refuses the read-only member's list, add and self-promotion.
      const memberApi = `${env.mailUrl}/api/v1/workspaces/personal/mail/mailboxes/${mailboxId}/members`;
      expect(
        (await member.page.request.get(`${memberApi}/candidates`)).status()
      ).toBe(403);
      for (const email of [OWNER, MEMBER]) {
        const refused = await member.page.request.post(memberApi, {
          data: { email, role: 'owner' },
          headers: { origin: env.mailUrl },
        });
        expect(refused.status()).toBe(403);
      }

      // Report spam moves the mail from Inbox to Spam, and Not spam returns it.
      const mailboxApi = `${env.mailUrl}/api/v1/workspaces/personal/mail/mailboxes/${mailboxId}`;
      const messageId = await seedReceivedMessage({
        mailboxId,
        subject: `Subject ${localPart}`,
        supabaseUrl: env.supabaseUrl,
      });
      const folders = async () => {
        const listed: string[] = [];
        for (const folder of ['inbox', 'spam', 'trash']) {
          const response = await owner.page.request.get(
            `${mailboxApi}/messages?folder=${folder}`
          );
          expect(response.ok()).toBe(true);
          if ((await response.text()).includes(messageId)) listed.push(folder);
        }
        return listed;
      };
      const report = (page: Page, verdict: string) =>
        page.request.post(`${mailboxApi}/messages/${messageId}/spam`, {
          data: { verdict },
          headers: { origin: env.mailUrl },
        });
      expect(await folders()).toEqual(['inbox']);
      expect((await report(member.page, 'spam')).status()).toBe(403);
      expect(await folders()).toEqual(['inbox']);
      expect((await report(owner.page, 'spam')).ok()).toBe(true);
      expect(await folders()).toEqual(['spam']);
      // Deleting spam and restoring it returns it to Spam, not to Inbox.
      for (const [action, folder] of [
        ['trash', 'trash'],
        ['restore', 'spam'],
      ]) {
        const moved = await owner.page.request.patch(
          `${mailboxApi}/messages/bulk`,
          {
            data: { action, messageIds: [messageId] },
            headers: { origin: env.mailUrl },
          }
        );
        expect(moved.ok()).toBe(true);
        expect(await folders()).toEqual([folder]);
      }
      expect((await report(owner.page, 'not_spam')).ok()).toBe(true);
      expect(await folders()).toEqual(['inbox']);

      // Removing the member takes the mailbox away and falls back to their own.
      await memberRow.getByRole('button', { name: /^Remove / }).click();
      await owner.page
        .getByRole('dialog')
        .last()
        .getByRole('button', { exact: true, name: 'Remove' })
        .click();
      await expect(owner.page.getByText('Member removed')).toBeVisible();
      await member.page.reload({ waitUntil: 'domcontentloaded' });
      await expect(accountTrigger(member.page)).not.toContainText(name);
      await openSwitcher(member.page);
      await expect(mailboxChoices(member.page)).not.toContainText(address);

      // Delete the mailbox.
      await owner.page
        .getByRole('button', { exact: true, name: 'Delete' })
        .click();
      await owner.page.getByRole('button', { name: 'Delete mailbox' }).click();
      await expect(owner.page.getByText(`Deleted ${address}`)).toBeVisible();
    } finally {
      await member.context.close();
      await owner.context.close();
    }
  });
});
