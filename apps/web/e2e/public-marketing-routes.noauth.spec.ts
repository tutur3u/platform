import { expect, type Page, type Response, test } from '@playwright/test';
import { DEFAULT_LOCALE } from './helpers/constants';
import {
  expectNoPublicRouteRuntimeError,
  expectPublicRouteRedirect,
} from './helpers/public-routes';

const productRoutes = [
  {
    path: `/${DEFAULT_LOCALE}/products/ai`,
    heading: 'Five systems, one assistant you talk to',
    primaryCta: 'Start with Mira',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/calendar`,
    heading: 'A calendar that defends your day',
    primaryCta: 'Open Calendar',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/crm`,
    heading: 'Every customer, and everything you promised them',
    primaryCta: 'Open Contacts',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/documents`,
    heading: 'Write it down where the work already lives',
    primaryCta: 'Start writing',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/drive`,
    heading: 'Your files, where the rest of the work is',
    primaryCta: 'Open Drive',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/finance`,
    heading: 'Know where the money went, without the spreadsheet',
    primaryCta: 'Open Finance',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/inventory`,
    heading: 'Stock counts that match the shelf',
    primaryCta: 'Open Inventory',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/lms`,
    heading: 'Courses, assignments and where each learner stands',
    primaryCta: 'Open Learn',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/mail`,
    heading: 'An inbox that hands work to the rest of your day',
    primaryCta: 'Open Mail',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/tasks`,
    heading: 'Work that stays where you left it',
    primaryCta: 'Open Tasks',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/workflows`,
    heading: 'The routine parts, handled without you',
    primaryCta: 'Set up your workspace',
  },
];

const legalRoutes = [
  {
    path: `/${DEFAULT_LOCALE}/acceptable-use`,
    heading: 'Acceptable Use',
    summaryHeading: 'At a glance',
    effectiveDate: 'February 6, 2026',
  },
  {
    path: `/${DEFAULT_LOCALE}/community-guidelines`,
    heading: 'Community Guidelines',
    summaryHeading: 'Guidelines at a Glance',
    effectiveDate: 'February 6, 2026',
  },
  {
    path: `/${DEFAULT_LOCALE}/privacy`,
    heading: 'Privacy Policy',
    summaryHeading: 'Privacy at a glance',
    effectiveDate: 'August 15, 2026',
  },
  {
    path: `/${DEFAULT_LOCALE}/terms`,
    heading: 'Terms of Service',
    summaryHeading: 'Terms at a glance',
    effectiveDate: 'August 15, 2026',
  },
];

const staticMarketingRoutes = [
  {
    path: `/${DEFAULT_LOCALE}/about`,
    heading: 'Unlocking Human Potential Through Intelligent Technology',
  },
  {
    path: `/${DEFAULT_LOCALE}/contact`,
    heading: "Let's Build Together",
  },
  {
    path: `/${DEFAULT_LOCALE}/contributors`,
    heading: 'Built in the open',
  },
  {
    path: `/${DEFAULT_LOCALE}/models`,
    heading: 'AI Models Directory',
  },
  {
    path: `/${DEFAULT_LOCALE}/changelog`,
    heading: "What's New in Tuturuuu",
  },
  {
    path: `/${DEFAULT_LOCALE}/women-in-tech`,
    heading:
      'From Vietnam to the World: Women Leading the Future of Technology',
  },
  {
    path: '/vi/about',
    heading: 'Giải Phóng Tiềm Năng Con Người Thông Qua Công Nghệ Thông Minh',
  },
  {
    path: `/${DEFAULT_LOCALE}/partners`,
    heading: 'Better together',
  },
  {
    path: `/${DEFAULT_LOCALE}/branding`,
    heading: 'Tuturuuu Branding',
  },
  {
    path: `/${DEFAULT_LOCALE}/blog`,
    heading: 'Coming, not yet',
  },
  {
    path: `/${DEFAULT_LOCALE}/careers`,
    heading: 'Build the Future of Human Potential',
  },
  {
    path: `/${DEFAULT_LOCALE}/facebook-mockup`,
    heading: 'Facebook Mockup',
  },
  {
    path: `/${DEFAULT_LOCALE}/security`,
    heading: 'How we protect your data',
  },
  {
    path: `/${DEFAULT_LOCALE}/security/bug-bounty`,
    heading: 'Thank you to the people who make Tuturuuu safer',
  },
  {
    path: `/${DEFAULT_LOCALE}/security/policy`,
    heading: 'Tuturuuu security policy for responsible disclosure',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/education`,
    heading: 'Transform Your Educational Institution',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/construction`,
    heading: 'Transform Your Construction Business',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/hospitality`,
    heading: 'Transform Your Hospitality Business',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/manufacturing`,
    heading: 'Transform Your Manufacturing Operations',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/realestate`,
    heading: 'Transform Your Real Estate Business',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/restaurants`,
    heading: 'Transform Your Restaurant Operations',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/retail`,
    heading: 'Transform Your Retail Business',
  },
  {
    path: `/${DEFAULT_LOCALE}/ui`,
    heading: 'Tuturuuu UI',
  },
  {
    path: `/${DEFAULT_LOCALE}/ui/components`,
    heading: 'Components',
  },
  {
    path: `/${DEFAULT_LOCALE}/ui/components/button`,
    heading: 'Button',
  },
  {
    path: `/${DEFAULT_LOCALE}/ui/contributing`,
    heading: 'Contributing',
  },
  {
    path: `/${DEFAULT_LOCALE}/ui/setup`,
    heading: 'Setup',
  },
  {
    path: `/${DEFAULT_LOCALE}/design`,
    heading: 'Tuturuuu UI',
  },
  {
    path: `/${DEFAULT_LOCALE}/design/components`,
    heading: 'Components',
  },
  {
    path: `/${DEFAULT_LOCALE}/design/components/button`,
    heading: 'Button',
  },
  {
    path: `/${DEFAULT_LOCALE}/design/contributing`,
    heading: 'Contributing',
  },
  {
    path: `/${DEFAULT_LOCALE}/design/setup`,
    heading: 'Setup',
  },
  {
    path: `/${DEFAULT_LOCALE}/visualizations/horse-racing`,
    heading: 'Horse Racing Algorithm Visualization',
  },
];

const dynamicNotFoundRoutes = [
  {
    path: `/${DEFAULT_LOCALE}/ai/chats/__e2e_missing_chat_id__`,
  },
  {
    path: `/${DEFAULT_LOCALE}/changelog/__e2e_missing_changelog_slug__`,
  },
  {
    path: `/${DEFAULT_LOCALE}/documents/__e2e_missing_document_id__`,
  },
  {
    path: `/${DEFAULT_LOCALE}/share/course/__e2e_missing_course_id__`,
  },
  {
    path: `/${DEFAULT_LOCALE}/share/course/__e2e_missing_course_id__/modules/__e2e_missing_module_id__`,
  },
];

const expectPublicDynamicNotFound = async (
  page: Page,
  response: Response | null
) => {
  expect(response).toBeTruthy();
  // App Router can stream not-found boundaries after the shell starts, which
  // leaves the HTTP status at 200 while still rendering the public 404 UI.
  expect([200, 404]).toContain(response?.status());
  await expect(page.getByRole('heading', { name: '404' }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByText('The page you are looking for does not exist.').first()
  ).toBeVisible();
};

// TanStack migrates `/:locale`; bare `/` remains the migration dashboard.
const landingRoutes =
  process.env.DOCKER_WEB_FRONTEND === 'tanstack'
    ? [{ path: `/${DEFAULT_LOCALE}` }]
    : [{ path: '/' }, { path: `/${DEFAULT_LOCALE}` }];

const toolsAppQrRedirectLocation =
  /^https:\/\/(?:(?:[a-z0-9-]+\.)?tools\.tuturuuu\.localhost(?::\d+)?|tools\.tuturuuu\.com)\/qr\?utm_source=e2e&tag=a&tag=b$/u;
const toolsAppRandomRedirectLocation =
  /^https:\/\/(?:(?:[a-z0-9-]+\.)?tools\.tuturuuu\.localhost(?::\d+)?|tools\.tuturuuu\.com)\/random\?utm_source=e2e&tag=a&tag=b$/u;

const redirects = [
  {
    path: `/${DEFAULT_LOCALE}/calendar/meet-together`,
    location: '/meet-together',
  },
  {
    path: `/${DEFAULT_LOCALE}/calendar/meet-together/plans/summer`,
    location: '/meet-together/plans/summer',
  },
  {
    path: `/${DEFAULT_LOCALE}/pricing`,
    location: '/pricing',
  },
  {
    path: `/${DEFAULT_LOCALE}/products/meet-together`,
    location: '/meet-together',
  },
  {
    path: `/${DEFAULT_LOCALE}/qr-generator?utm_source=e2e&tag=a&tag=b`,
    location: toolsAppQrRedirectLocation,
  },
  {
    path: `/${DEFAULT_LOCALE}/tools/random?utm_source=e2e&tag=a&tag=b`,
    location: toolsAppRandomRedirectLocation,
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/healthcare`,
    location: '/solutions/healthcare',
  },
  {
    path: `/${DEFAULT_LOCALE}/solutions/pharmacies`,
    location: '/solutions/pharmacies',
  },
  {
    path: '/pricing',
    location: '/?hash-nav=1#pricing',
  },
  {
    path: '/solutions/healthcare',
    location: '/products',
  },
  {
    path: '/solutions/pharmacies',
    location: '/products',
  },
  {
    path: '/products/meet-together',
    location: '/meet-together',
  },
  {
    path: '/qr-generator?utm_source=e2e&tag=a&tag=b',
    location: toolsAppQrRedirectLocation,
  },
  {
    path: '/tools/random?utm_source=e2e&tag=a&tag=b',
    location: toolsAppRandomRedirectLocation,
  },
];

test.describe('Public migrated marketing routes', () => {
  for (const route of productRoutes) {
    test(`renders product route ${route.path}`, async ({ page }) => {
      const response = await page.goto(route.path, {
        waitUntil: 'domcontentloaded',
      });

      expect(response?.ok()).toBe(true);
      await expect(
        page.getByRole('heading', { name: route.heading }).first()
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByRole('link', { name: route.primaryCta }).first()
      ).toBeVisible();
      await expect(
        page.getByRole('link', { name: 'Talk to us' }).first()
      ).toBeVisible();
      await expectNoPublicRouteRuntimeError(page);
    });
  }

  for (const route of legalRoutes) {
    test(`renders legal route ${route.path}`, async ({ page }) => {
      const response = await page.goto(route.path, {
        waitUntil: 'domcontentloaded',
      });

      expect(response?.ok()).toBe(true);
      await expect(
        page.getByRole('heading', { name: route.heading }).first()
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByRole('heading', { name: route.summaryHeading }).first()
      ).toBeVisible();
      await expect(
        page.getByText(`Effective ${route.effectiveDate}`).first()
      ).toBeVisible();
      await expectNoPublicRouteRuntimeError(page);
    });
  }

  for (const route of landingRoutes) {
    test(`renders landing route ${route.path}`, async ({ page }) => {
      const response = await page.goto(route.path, {
        waitUntil: 'domcontentloaded',
      });

      expect(response?.ok()).toBe(true);
      await expect(
        page
          .getByRole('heading', {
            level: 1,
            name:
              process.env.DOCKER_WEB_FRONTEND === 'tanstack'
                ? /Work Smarter\.\s+Live Better\./u
                : /Your Team\.\s+One Workspace\./u,
          })
          .first()
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page
          .getByRole('heading', {
            name: 'One workspace. Every part of the job.',
          })
          .first()
      ).toBeVisible();
      await expectNoPublicRouteRuntimeError(page);
    });
  }

  for (const route of staticMarketingRoutes) {
    test(`renders static marketing route ${route.path}`, async ({ page }) => {
      const response = await page.goto(route.path, {
        waitUntil: 'domcontentloaded',
      });

      expect(response?.ok()).toBe(true);
      await expect(
        page.getByRole('heading', { name: route.heading }).first()
      ).toBeVisible({ timeout: 30_000 });
      await expectNoPublicRouteRuntimeError(page);
    });
  }

  for (const route of dynamicNotFoundRoutes) {
    test(`preserves public dynamic not-found route ${route.path}`, async ({
      page,
    }) => {
      const response = await page.goto(route.path, {
        waitUntil: 'domcontentloaded',
      });

      await expectPublicDynamicNotFound(page, response);
      await expectNoPublicRouteRuntimeError(page);
    });
  }

  test('renders offline fallback route', async ({ page }) => {
    const response = await page.goto('/~offline', {
      waitUntil: 'domcontentloaded',
    });

    expect(response?.ok()).toBe(true);
    await expect(
      page.getByRole('heading', { name: "You're Offline" })
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Try Again' })).toBeVisible();
    await expectNoPublicRouteRuntimeError(page);
  });

  for (const redirect of redirects) {
    test(`preserves redirect contract for ${redirect.path}`, async ({
      request,
    }) => {
      await expectPublicRouteRedirect(
        request,
        redirect.path,
        redirect.location
      );
    });
  }
});
