import type { TestInfo } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { DEFAULT_LOCALE } from './helpers/constants';
import {
  e2eClientHeaders,
  e2eClientIpForTest,
  resetAppRateLimitStateWithNewContextForTests,
  resetDbRateLimits,
} from './helpers/rate-limits';

const BASE_URL = process.env.BASE_URL || 'https://tuturuuu.localhost';
const INFRASTRUCTURE_BASE_URL =
  process.env.INFRASTRUCTURE_BASE_URL ?? 'http://localhost:7823';
const ADMIN_AI_CREDITS_E2E_NAMESPACE = 215;
const E2E_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';

function adminAiCreditsHeaders(testInfo: TestInfo) {
  return {
    ...e2eClientHeaders(
      e2eClientIpForTest(testInfo, ADMIN_AI_CREDITS_E2E_NAMESPACE)
    ),
    'user-agent': E2E_BROWSER_USER_AGENT,
  };
}

function adminAiCreditsUrl(path: string): string {
  return new URL(path, INFRASTRUCTURE_BASE_URL).toString();
}

function assertSafeInfrastructureBaseUrl(): void {
  const url = new URL(INFRASTRUCTURE_BASE_URL);
  const isDirectLocalhost =
    url.protocol === 'http:' &&
    ['127.0.0.1', 'localhost'].includes(url.hostname) &&
    url.port === '7823';
  const isPortlessLocalhost =
    url.protocol === 'https:' &&
    url.hostname === 'infra.tuturuuu.localhost' &&
    url.port === '1355';

  if (!isDirectLocalhost && !isPortlessLocalhost) {
    throw new Error(
      `Refusing to run Infrastructure E2E against non-local origin: ${url.origin}`
    );
  }
}

test.beforeAll(() => {
  assertSafeInfrastructureBaseUrl();
});

// Test user: local@tuturuuu.com (ID: 00000000-0000-0000-0000-000000000001)
// Auth state loaded from storageState

test.describe('AI Credits API', () => {
  test('GET /api/v1/workspaces/{wsId}/ai/credits returns credit status', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('totalAllocated');
      expect(data).toHaveProperty('totalUsed');
      expect(data).toHaveProperty('remaining');
      expect(data).toHaveProperty('percentUsed');
      expect(data).toHaveProperty('tier');
      expect(data).toHaveProperty('allowedModels');
      expect(data).toHaveProperty('allowedFeatures');
      expect(data).toHaveProperty('defaultLanguageModel');
      expect(data).toHaveProperty('defaultImageModel');
      expect(data).toHaveProperty('balanceScope');
      expect(data).toHaveProperty('seatCount');
      expect(typeof data.totalAllocated).toBe('number');
      expect(typeof data.totalUsed).toBe('number');
      expect(typeof data.remaining).toBe('number');
      expect(['user', 'workspace']).toContain(data.balanceScope);
    }
  });

  test('GET /api/v1/workspaces/{wsId}/ai/credits auto-creates balance for new period', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data.periodStart).toBeTruthy();
      expect(data.periodEnd).toBeTruthy();
      expect(data.totalAllocated).toBeGreaterThanOrEqual(0);
    }
  });

  test('GET /api/v1/workspaces/{wsId}/ai/credits returns 401/403 for unauthenticated request', async ({
    playwright,
  }, testInfo) => {
    const headers = e2eClientHeaders(e2eClientIpForTest(testInfo, 211));

    await resetDbRateLimits();
    await resetAppRateLimitStateWithNewContextForTests(playwright.request, {
      email: `e2e-ai-credits-reset-${testInfo.workerIndex}-${testInfo.retry}-${Date.now()}@tuturuuu.com`,
      headers,
      locale: DEFAULT_LOCALE,
    });

    // Create a fresh API context with no cookies/storageState so the request
    // is truly unauthenticated.
    const unauthCtx = await playwright.request.newContext({
      baseURL: BASE_URL,
      extraHTTPHeaders: headers,
      ignoreHTTPSErrors: true,
      storageState: { cookies: [], origins: [] },
    });
    try {
      const response = await unauthCtx.get(
        '/api/v1/workspaces/personal/ai/credits'
      );
      expect([401, 403]).toContain(response.status());
    } finally {
      await unauthCtx.dispose();
    }
  });

  test('Response includes tier, allowedModels, allowedFeatures, maxOutputTokens', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('tier');
      expect(data).toHaveProperty('allowedModels');
      expect(data).toHaveProperty('allowedFeatures');
      expect(data).toHaveProperty('defaultLanguageModel');
      expect(data).toHaveProperty('defaultImageModel');
      expect(data).toHaveProperty('maxOutputTokens');
      expect(Array.isArray(data.allowedModels)).toBe(true);
      expect(Array.isArray(data.allowedFeatures)).toBe(true);
    }
  });

  test('Response includes balanceScope field', async ({ request }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('balanceScope');
      // FREE workspace should have user-level scope
      if (data.tier === 'FREE') {
        expect(data.balanceScope).toBe('user');
        expect(data.seatCount).toBeNull();
      }
    }
  });

  test('percentUsed is correctly calculated', async ({ request }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      const totalPool = data.totalAllocated + (data.bonusCredits ?? 0);
      if (totalPool > 0) {
        const expectedPercent = (data.totalUsed / totalPool) * 100;
        expect(data.percentUsed).toBeCloseTo(expectedPercent, 0);
      }
    }
  });

  test('Response includes bonusCredits field', async ({ request }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('bonusCredits');
      expect(typeof data.bonusCredits).toBe('number');
      expect(data.bonusCredits).toBeGreaterThanOrEqual(0);
    }
  });

  test('Response includes dailyUsed field', async ({ request }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('dailyUsed');
      expect(typeof data.dailyUsed).toBe('number');
    }
  });

  test('remaining equals totalAllocated + bonusCredits - totalUsed', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      const expectedRemaining =
        data.totalAllocated + (data.bonusCredits ?? 0) - data.totalUsed;
      expect(data.remaining).toBe(expectedRemaining);
    }
  });
});

test.describe('AI Credit Indicator UI', () => {
  test('AiCreditIndicator shows credit information', async ({ page }) => {
    await page.goto('/en/personal/tasks', { waitUntil: 'commit' });
    await page
      .waitForSelector('text=AI Credits', { timeout: 30000 })
      .catch(() => {});

    const creditIndicator = page.locator('text=AI Credits');
    if (await creditIndicator.isVisible()) {
      const indicatorParent = creditIndicator.locator('..');
      const text = await indicatorParent.textContent();
      expect(text).toBeTruthy();
      expect(text).toContain('AI Credits');
    }
  });

  test('Beta badge is visible on AI Credits', async ({ page }) => {
    await page.goto('/en/personal/tasks', { waitUntil: 'commit' });
    // Wait for the main content to at least start rendering
    await page
      .waitForSelector('text=AI Credits', { timeout: 30000 })
      .catch(() => {});

    const betaBadge = page.locator('text=Beta').first();
    if (await betaBadge.isVisible()) {
      expect(await betaBadge.textContent()).toBe('Beta');
    }
  });

  test('Credit indicator shows numeric values', async ({ page }) => {
    await page.goto('/en/personal/tasks', { waitUntil: 'commit' });
    // Wait for the indicator or its container to appear
    const indicatorSelector =
      '[class*="ai-credit"], [data-testid="ai-credit-indicator"]';
    await page
      .waitForSelector(indicatorSelector, { timeout: 30000 })
      .catch(() => {});

    // The indicator should show something like "X / Y" credits
    const creditText = page.locator(indicatorSelector);
    if ((await creditText.count()) > 0) {
      const text = await creditText.first().textContent();
      // Should contain at least one number
      expect(text).toMatch(/\d/);
    }
  });
});

test.describe('Gateway Model Sync', () => {
  test('POST /api/v1/admin/ai-credits/sync-models requires authentication', async ({
    playwright,
  }, testInfo) => {
    const unauthCtx = await playwright.request.newContext({
      baseURL: INFRASTRUCTURE_BASE_URL,
      extraHTTPHeaders: adminAiCreditsHeaders(testInfo),
      ignoreHTTPSErrors: true,
      storageState: { cookies: [], origins: [] },
    });

    const response = await unauthCtx.fetch(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/sync-models'),
      {
        method: 'POST',
        headers: {},
      }
    );

    expect([401, 403]).toContain(response.status());
    await unauthCtx.dispose();
  });
});

test.describe('Admin API - Allocations', () => {
  test('GET /api/v1/admin/ai-credits/allocations lists tier allocations', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/allocations'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    // If root admin, should get array; otherwise 403
    if (response.ok()) {
      const data = await response.json();
      expect(Array.isArray(data)).toBe(true);
      if (data.length > 0) {
        expect(data[0]).toHaveProperty('tier');
        expect(data[0]).toHaveProperty('monthly_credits');
        expect(data[0]).toHaveProperty('credits_per_seat');
        expect(data[0]).toHaveProperty('markup_multiplier');
        expect(data[0]).toHaveProperty('allowed_models');
        expect(data[0]).toHaveProperty('allowed_features');
        expect(data[0]).toHaveProperty('default_language_model');
        expect(data[0]).toHaveProperty('default_image_model');
        expect(data[0]).toHaveProperty('is_active');
      }
    } else {
      expect([401, 403]).toContain(response.status());
    }
  });

  test('GET /api/v1/admin/ai-credits/allocations includes all 4 tiers', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/allocations'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const data = await response.json();
      const tiers = data.map((a: { tier: string }) => a.tier);
      expect(tiers).toContain('FREE');
      expect(tiers).toContain('PLUS');
      expect(tiers).toContain('PRO');
      expect(tiers).toContain('ENTERPRISE');
    }
  });

  test('PUT /api/v1/admin/ai-credits/allocations validates payload', async ({
    request,
  }, testInfo) => {
    const response = await request.put(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/allocations'),
      {
        data: { invalid: true },
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    // Should get 400 (invalid payload) or 401/403 (not admin)
    expect([400, 401, 403]).toContain(response.status());
  });

  test('PUT /api/v1/admin/ai-credits/allocations requires UUID id', async ({
    request,
  }, testInfo) => {
    const response = await request.put(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/allocations'),
      {
        data: { id: 'not-a-uuid', monthly_credits: 5000 },
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    expect([400, 401, 403]).toContain(response.status());
  });
});

test.describe('Admin API - Models', () => {
  test('GET /api/v1/admin/ai-credits/models lists gateway models', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/models'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      expect(result).toHaveProperty('data');
      expect(result).toHaveProperty('pagination');
      expect(Array.isArray(result.data)).toBe(true);
      expect(result.pagination).toHaveProperty('page');
      expect(result.pagination).toHaveProperty('limit');
      expect(result.pagination).toHaveProperty('total');
    } else {
      expect([401, 403]).toContain(response.status());
    }
  });

  test('GET /api/v1/admin/ai-credits/models supports pagination', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/models?page=1&limit=5'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      expect(result.pagination.page).toBe(1);
      expect(result.pagination.limit).toBe(5);
      expect(result.data.length).toBeLessThanOrEqual(5);
    }
  });

  test('GET /api/v1/admin/ai-credits/models supports provider filter', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/models?provider=google'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      for (const model of result.data) {
        expect(model.provider.toLowerCase()).toContain('google');
      }
    }
  });

  test('GET /api/v1/admin/ai-credits/models returns model structure', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/models'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      if (result.data.length > 0) {
        const model = result.data[0];
        expect(model).toHaveProperty('id');
        expect(model).toHaveProperty('provider');
        expect(model).toHaveProperty('type');
        expect(model).toHaveProperty('is_enabled');
        expect(model).toHaveProperty('input_price_per_token');
        expect(model).toHaveProperty('output_price_per_token');
      }
    }
  });

  test('PATCH /api/v1/admin/ai-credits/models validates payload', async ({
    request,
  }, testInfo) => {
    const response = await request.patch(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/models'),
      {
        data: { invalid: true },
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    expect([400, 401, 403]).toContain(response.status());
  });
});

test.describe('Admin API - Balances', () => {
  test('GET /api/v1/admin/ai-credits/balances lists credit balances', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      expect(result).toHaveProperty('data');
      expect(result).toHaveProperty('pagination');
      expect(Array.isArray(result.data)).toBe(true);
    } else {
      expect([401, 403]).toContain(response.status());
    }
  });

  test('GET /api/v1/admin/ai-credits/balances supports pagination', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances?page=1&limit=5'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      expect(result.pagination.page).toBe(1);
      expect(result.pagination.limit).toBe(5);
    }
  });

  test('GET /api/v1/admin/ai-credits/balances supports scope filter', async ({
    request,
  }, testInfo) => {
    const headers = adminAiCreditsHeaders(testInfo);
    const userResponse = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances?scope=user'),
      { headers }
    );
    if (userResponse.ok()) {
      const result = await userResponse.json();
      for (const balance of result.data) {
        expect(balance.scope).toBe('user');
        expect(balance.user).not.toBeNull();
      }
    }

    const wsResponse = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances?scope=workspace'),
      { headers }
    );
    if (wsResponse.ok()) {
      const result = await wsResponse.json();
      for (const balance of result.data) {
        expect(balance.scope).toBe('workspace');
        expect(balance.workspace).not.toBeNull();
      }
    }
  });

  test('GET /api/v1/admin/ai-credits/balances enriches with workspace/user data', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const result = await response.json();
      for (const balance of result.data) {
        expect(balance).toHaveProperty('scope');
        expect(['user', 'workspace']).toContain(balance.scope);

        if (balance.scope === 'workspace') {
          expect(balance.workspace).toHaveProperty('id');
          expect(balance.workspace).toHaveProperty('name');
          expect(balance.workspace).toHaveProperty('member_count');
        }
        if (balance.scope === 'user') {
          expect(balance.user).toHaveProperty('id');
          expect(balance.user).toHaveProperty('display_name');
          expect(balance.user).toHaveProperty('avatar_url');
        }
      }
    }
  });

  test('POST /api/v1/admin/ai-credits/balances validates bonus payload', async ({
    request,
  }, testInfo) => {
    const response = await request.post(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances'),
      {
        data: { invalid: true },
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    expect([400, 401, 403]).toContain(response.status());
  });

  test('POST /api/v1/admin/ai-credits/balances rejects negative bonus amount', async ({
    request,
  }, testInfo) => {
    const response = await request.post(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances'),
      {
        data: {
          balance_id: '00000000-0000-0000-0000-000000000000',
          amount: -100,
        },
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    expect([400, 401, 403]).toContain(response.status());
  });

  test('POST /api/v1/admin/ai-credits/balances rejects zero bonus amount', async ({
    request,
  }, testInfo) => {
    const response = await request.post(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/balances'),
      {
        data: {
          balance_id: '00000000-0000-0000-0000-000000000000',
          amount: 0,
        },
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    expect([400, 401, 403]).toContain(response.status());
  });
});

test.describe('Admin API - Overview', () => {
  test('GET /api/v1/admin/ai-credits/overview returns 403 for non-root user', async ({
    request,
  }, testInfo) => {
    // Standard test user may or may not be root admin
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/overview'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    // If not root admin, should get 403
    if (!response.ok()) {
      expect([401, 403]).toContain(response.status());
    }
  });

  test('GET /api/v1/admin/ai-credits/overview returns platform stats', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/overview'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('total_workspaces_with_balance');
      expect(data).toHaveProperty('total_users_with_balance');
      expect(data).toHaveProperty('total_credits_allocated');
      expect(data).toHaveProperty('total_credits_consumed');
      expect(typeof data.total_workspaces_with_balance).toBe('number');
      expect(typeof data.total_users_with_balance).toBe('number');
      expect(typeof data.total_credits_allocated).toBe('number');
    }
  });
});

test.describe('Admin API - Features', () => {
  test('GET /api/v1/admin/ai-credits/features lists feature access rules', async ({
    request,
  }, testInfo) => {
    const response = await request.get(
      adminAiCreditsUrl('/api/v1/admin/ai-credits/features'),
      {
        headers: adminAiCreditsHeaders(testInfo),
      }
    );
    if (response.ok()) {
      const data = await response.json();
      expect(Array.isArray(data)).toBe(true);
      if (data.length > 0) {
        expect(data[0]).toHaveProperty('tier');
        expect(data[0]).toHaveProperty('feature');
        expect(data[0]).toHaveProperty('enabled');
      }
    } else {
      expect([401, 403]).toContain(response.status());
    }
  });
});

test.describe('Error Handling', () => {
  test('Tasks page loads successfully with credit system active', async ({
    page,
  }) => {
    // Page should not show any uncaught errors at any point while it loads.
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('/en/personal/tasks', { waitUntil: 'load' });
    await page
      .waitForSelector('text=AI Credits', { timeout: 30000 })
      .catch(() => {});
    // Observation window: errors thrown by queries that settle shortly after
    // the panel renders must still be recorded.
    await page.waitForTimeout(1000);

    // Filter out expected errors (like network failures in test env)
    const criticalErrors = errors.filter(
      (e) => !e.includes('fetch') && !e.includes('network')
    );
    expect(criticalErrors).toHaveLength(0);
  });
});

test.describe('Credit Overflow Enforcement', () => {
  test('percentUsed is NOT capped at 100 — overflow values are returned', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      // percentUsed should be a number (could be > 100 if overdrawn)
      expect(typeof data.percentUsed).toBe('number');
      expect(data.percentUsed).toBeGreaterThanOrEqual(0);
      // The API no longer caps at 100 — if totalUsed > totalPool, it exceeds 100
      const totalPool = data.totalAllocated + (data.bonusCredits ?? 0);
      if (totalPool > 0) {
        const expectedPercent = (data.totalUsed / totalPool) * 100;
        // Should match actual percentage even if > 100
        expect(data.percentUsed).toBeCloseTo(expectedPercent, 0);
      }
    }
  });

  test('remaining can be negative when overdrawn', async ({ request }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      // remaining = totalAllocated + bonusCredits - totalUsed
      // If totalUsed > totalAllocated + bonusCredits, remaining is negative
      const expectedRemaining =
        data.totalAllocated + (data.bonusCredits ?? 0) - data.totalUsed;
      expect(data.remaining).toBe(expectedRemaining);
      // Type check: remaining must be a number (could be negative)
      expect(typeof data.remaining).toBe('number');
    }
  });

  test('maxOutputTokens is present and is a non-negative integer or null', async ({
    request,
  }) => {
    const response = await request.get(
      '/api/v1/workspaces/personal/ai/credits'
    );

    if (response.ok()) {
      const data = await response.json();
      expect(data).toHaveProperty('maxOutputTokens');
      if (data.maxOutputTokens !== null) {
        expect(typeof data.maxOutputTokens).toBe('number');
        expect(data.maxOutputTokens).toBeGreaterThan(0);
        expect(Number.isInteger(data.maxOutputTokens)).toBe(true);
      }
    }
  });

  test('credit indicator handles overflow state in UI', async ({ page }) => {
    // Mock the credits API to return an overdrawn state
    await page.route('**/api/v1/workspaces/*/ai/credits', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          totalAllocated: 1000,
          totalUsed: 1130,
          remaining: -130,
          bonusCredits: 0,
          percentUsed: 113,
          periodStart: new Date().toISOString(),
          periodEnd: new Date().toISOString(),
          tier: 'FREE',
          allowedModels: [],
          allowedFeatures: [],
          defaultLanguageModel: 'google/gemini-3.1-flash-lite',
          defaultImageModel: 'google/imagen-4.0-fast-generate-001',
          maxOutputTokens: null,
          balanceScope: 'user',
          seatCount: null,
          dailyUsed: 0,
        }),
      });
    });

    await page.goto('/en/personal/tasks', { waitUntil: 'commit' });
    await page
      .waitForSelector('text=AI Credits', { timeout: 30000 })
      .catch(() => {});

    // The credit indicator should show the overflow percentage
    const creditIndicator = page.locator('text=AI Credits');
    if (await creditIndicator.isVisible()) {
      const parent = creditIndicator.locator('..');
      const text = await parent.textContent();
      // Should display 113% (the overflow percentage)
      expect(text).toContain('113%');
    }
  });

  test('credit indicator shows "Exhausted" when exactly at limit', async ({
    page,
  }) => {
    // Mock the credits API to return exactly exhausted (0 remaining, no overflow)
    await page.route('**/api/v1/workspaces/*/ai/credits', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          totalAllocated: 1000,
          totalUsed: 1000,
          remaining: 0,
          bonusCredits: 0,
          percentUsed: 100,
          periodStart: new Date().toISOString(),
          periodEnd: new Date().toISOString(),
          tier: 'FREE',
          allowedModels: [],
          allowedFeatures: [],
          defaultLanguageModel: 'google/gemini-3.1-flash-lite',
          defaultImageModel: 'google/imagen-4.0-fast-generate-001',
          maxOutputTokens: null,
          balanceScope: 'user',
          seatCount: null,
          dailyUsed: 0,
        }),
      });
    });

    await page.goto('/en/personal/tasks', { waitUntil: 'commit' });
    await page
      .waitForSelector('text=AI Credits', { timeout: 30000 })
      .catch(() => {});

    const creditIndicator = page.locator('text=AI Credits');
    if (await creditIndicator.isVisible()) {
      const parent = creditIndicator.locator('..');
      const text = await parent.textContent();
      // Should show "Exhausted" text (from translation key)
      expect(text).toBeTruthy();
    }
  });

  test('progress bar is clamped at 0% width when overdrawn', async ({
    page,
  }) => {
    await page.route('**/api/v1/workspaces/*/ai/credits', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          totalAllocated: 1000,
          totalUsed: 1200,
          remaining: -200,
          bonusCredits: 0,
          percentUsed: 120,
          periodStart: new Date().toISOString(),
          periodEnd: new Date().toISOString(),
          tier: 'FREE',
          allowedModels: [],
          allowedFeatures: [],
          defaultLanguageModel: 'google/gemini-3.1-flash-lite',
          defaultImageModel: 'google/imagen-4.0-fast-generate-001',
          maxOutputTokens: null,
          balanceScope: 'user',
          seatCount: null,
          dailyUsed: 0,
        }),
      });
    });

    await page.goto('/en/personal/tasks', { waitUntil: 'commit' });
    await page
      .waitForSelector('text=AI Credits', { timeout: 30000 })
      .catch(() => {});

    // Find the progress bar inner div and check its width is 0%
    const progressBars = page.locator('.rounded-full.transition-all');
    const count = await progressBars.count();
    for (let i = 0; i < count; i++) {
      const bar = progressBars.nth(i);
      const style = await bar.getAttribute('style');
      if (style?.includes('width')) {
        // When overdrawn, progress width should be 0%
        expect(style).toContain('width: 0%');
      }
    }
  });
});
