import { randomUUID } from 'node:crypto';
import {
  type BrowserContext,
  expect,
  type Page,
  test as base,
} from '@playwright/test';
import { assertSafeE2EEnvironment } from './environment';
import { e2eClientHeaders, e2eClientIpForTest } from './rate-limits';
import { postRestRow, serviceHeaders, SUPABASE_URL } from './supabase-rest';

export type OfficeEditor = 'sheets' | 'slides';

const editors = {
  sheets: { create: 'New workbook', flag: 'ENABLE_SHEETS', title: 'Sheets' },
  slides: { create: 'New deck', flag: 'ENABLE_SLIDES', title: 'Slides' },
} as const;

interface OfficeFixture {
  workspaceId: string;
  signIn: (context: BrowserContext) => Promise<string>;
  enable: (editor: OfficeEditor) => Promise<void>;
  editorPath: (editor: OfficeEditor) => string;
}

export const test = base.extend<{ office: OfficeFixture }>({
  office: async ({ context, request }, use, testInfo) => {
    const { baseUrl } = assertSafeE2EEnvironment();
    const headers = e2eClientHeaders(e2eClientIpForTest(testInfo, 219));
    const workspaceId = randomUUID();
    const users = new Set<string>();
    let workspaceCreated = false;

    async function signIn(target: BrowserContext) {
      const response = await target.request.post(
        `${baseUrl}/api/auth/dev-session`,
        {
          data: {
            completeOnboarding: true,
            email: `e2e-office-${randomUUID()}@tuturuuu.com`,
            locale: 'en',
            resetRateLimits: true,
          },
          headers,
        }
      );
      expect(response.status(), 'local Office sign-in').toBe(200);

      const profile = await target.request.get(
        `${baseUrl}/api/v1/users/me/profile`,
        { headers }
      );
      expect(profile.status(), 'signed-in fixture profile').toBe(200);
      const { id } = (await profile.json()) as { id: string };
      expect(id).toMatch(/^[\da-f-]{36}$/u);
      users.add(id);
      return id;
    }

    try {
      const owner = await signIn(context);
      await postRestRow({
        request,
        table: 'workspaces',
        data: {
          creator_id: owner,
          handle: `e2e-office-${workspaceId.slice(0, 8)}`,
          id: workspaceId,
          name: 'Office E2E',
          personal: false,
        },
      });
      workspaceCreated = true;

      await use({
        workspaceId,
        signIn,
        enable: async (editor) => {
          await postRestRow({
            request,
            table: 'workspace_secrets',
            data: {
              ws_id: workspaceId,
              name: editors[editor].flag,
              value: 'true',
            },
          });
        },
        editorPath: (editor) => `/${workspaceId}/office/${editor}`,
      });
    } finally {
      if (workspaceCreated) {
        const response = await request.delete(
          `${SUPABASE_URL}/rest/v1/workspaces?id=eq.${workspaceId}`,
          { headers: serviceHeaders() }
        );
        expect
          .soft(response.status(), 'delete Office fixture workspace')
          .toBe(204);
      }
      for (const id of users) {
        const response = await request.delete(
          `${SUPABASE_URL}/auth/v1/admin/users/${id}`,
          { headers: serviceHeaders() }
        );
        expect.soft(response.status(), 'delete Office fixture user').toBe(200);
      }
    }
  },
});

export async function createOfficeItem(
  page: Page,
  office: OfficeFixture,
  editor: OfficeEditor,
  title: string
) {
  await page.goto(office.editorPath(editor));
  await expect(
    page.getByRole('heading', { name: editors[editor].title, exact: true })
  ).toBeVisible();
  await page
    .getByRole('link', { name: editors[editor].create, exact: true })
    .click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: title, exact: true })
  ).toBeVisible();
  await expect(page).toHaveURL(
    new RegExp(`${office.editorPath(editor)}/[\\da-f-]{36}$`, 'u')
  );
  return new URL(page.url()).pathname.slice(-36);
}

export function officeItemApiPath(wsId: string, itemId: string) {
  return `/api/v1/workspaces/${wsId}/office/items/${itemId}`;
}

export async function saveOfficeItem(page: Page, apiPath: string) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.request().method() === 'PUT' &&
        new URL(candidate.url()).pathname === `${apiPath}/content`
    ),
    page.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  return response;
}
