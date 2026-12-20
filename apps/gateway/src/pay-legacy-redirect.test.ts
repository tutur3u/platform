import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handleSubdomainRedirect } from './subdomain-redirect';

const DOC_NAV = {
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'document',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

function setup(status: string | undefined = '307') {
  const fetch = vi.fn(
    async (request: Request) =>
      new Response(`pay ${request.method} ${new URL(request.url).pathname}`, {
        status: 200,
      })
  );
  return {
    fetch,
    env: {
      SUBDOMAIN_REDIRECT_APPS: 'pay',
      APP_PAY: { fetch },
      ...(status === undefined ? {} : { PAY_LEGACY_REDIRECT_STATUS: status }),
    },
  };
}

describe('Pay legacy redirect declaration and callback exclusions (Y3)', () => {
  it('declares apps/gateway/redirect-apps/pay.json at 307 canary', () => {
    const declaration = JSON.parse(
      readFileSync(resolve(__dirname, '../redirect-apps/pay.json'), 'utf8')
    );
    expect(declaration).toEqual({
      service: 'tuturuuu-pay',
      status: '307',
    });
  });

  it.each([
    ['GET', '/', ''],
    ['HEAD', '/', ''],
    ['GET', '/dashboard', '/dashboard'],
    ['GET', '/dashboard/', '/dashboard'],
    ['GET', '/en/dashboard/', '/en/dashboard'],
    ['GET', '/vi/dashboard/', '/vi/dashboard'],
    ['GET', '/personal/billing', '/personal/billing'],
    ['GET', '/personal/billing/', '/personal/billing'],
    [
      'GET',
      '/en/personal/billing/?tab=plans&ref=a%2Fb&ref=2',
      '/en/personal/billing?tab=plans&ref=a%2Fb&ref=2',
    ],
    ['GET', '/checkout-guide/', '/checkout-guide'],
  ] as const)(
    'redirects %s %s to /pay%s at 307 canary',
    async (method, path, suffix) => {
      const { env, fetch } = setup('307');
      const response = await handleSubdomainRedirect(
        new Request(`https://pay.tuturuuu.com${path}`, {
          method,
          headers: DOC_NAV,
        }),
        env
      );
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/pay${suffix}`
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('strict-transport-security')).toBe(
        'max-age=63072000'
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  it.each([
    // Polar webhooks, cron jobs, auth, invoice and checkout APIs
    '/api/payment/webhooks',
    '/api/cron/payment/products',
    '/api/cron/payment/subscriptions',
    '/api/cron/payment/orders',
    '/api/auth/logout',
    '/api/auth/refresh-app-session',
    '/api/auth/verify-app-token',
    '/api/billing/personal/invoice',
    '/api/payment/orders/ord-1/invoice',
    '/api/payment/credit-packs/checkouts',
    '/api/payment/subscriptions/sub-1/checkouts',
    '/api/build-info',
    // Polar browser checkout return callback (localized, slashed, mixed-case)
    '/personal/billing/success?checkoutId=chk_1',
    '/en/personal/billing/success?checkoutId=chk_1',
    '/vi/personal/billing/success/?checkoutId=chk_1',
    '//personal//billing/success?checkoutId=chk_1',
    '/EN/PERSONAL/BILLING/SUCCESS?checkoutId=chk_1',
    '/11111111-1111-4111-8111-111111111111/billing/success?checkoutId=chk_2',
    '/personal/billing/%73uccess?checkoutId=fixture',
    '/personal/billing/%2573uccess?checkoutId=fixture',
    '/en/personal/billing/%2573uccess?checkoutId=fixture',
    '/%2563heckout/polar',
    '/en/%2563heckout/return',
    '/%2569nvoice/inv_1',
    '/%2570ayment/callback',
    '/%2577ebhooks/polar',
    '/en/personal/billing/%73uccess?checkoutId=fixture',
    '/vi/personal/billing/%73uccess/?checkoutId=fixture',
    '/personal/billing/success.',
    '/personal/billing/success%2Fextra',
    '/personal/billing/success%5Cextra',
    '/personal/billing/success%00',
    '/%63heckout/polar',
    '/en/%63heckout/return',
    '/vi/%69nvoice/inv_1',
    '/en/%70ayment/callback',
    '/%77ebhooks/polar',
    '/checkout.',
    '/invoice.',
    '/payment.',
    '/callback.',
    '/webhook.',
    // Pay checkout, invoice, payment, provider callback, webhook and auth routes
    '/checkout',
    '/checkout/polar',
    '/en/checkout/return?session=1',
    '/vi/checkouts/chk_1',
    '/invoice/inv_1',
    '/en/invoices/inv_1',
    '/payment/callback?code=1',
    '/vi/payments/return',
    '/callback/polar?state=1',
    '/en/callbacks/provider',
    '/webhook/polar',
    '/webhooks/polar',
    '/en/webhooks/polar',
    '/auth/callback?code=1',
    '/verify-token?token=fixture',
    '/en/verify-token?token=fixture',
    '/favicon.ico',
    '/sitemap.xml',
    '/robots.txt',
  ])('keeps Pay callback/machine path %s on APP_PAY', async (path) => {
    const { env, fetch } = setup('307');
    const request = new Request(`https://pay.tuturuuu.com${path}`, {
      headers: DOC_NAV,
    });
    const response = await handleSubdomainRedirect(request, env);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it('forwards POST webhooks with body intact to APP_PAY', async () => {
    const { env, fetch } = setup('307');
    const request = new Request(
      'https://pay.tuturuuu.com/api/payment/webhooks',
      {
        method: 'POST',
        headers: { ...DOC_NAV, 'content-type': 'application/json' },
        body: '{"type":"order.created"}',
      }
    );
    const response = await handleSubdomainRedirect(request, env);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(request);
  });

  it('answers 503 with no Location when APP_PAY binding is absent', async () => {
    const response = await handleSubdomainRedirect(
      new Request('https://pay.tuturuuu.com/en/dashboard/', {
        headers: DOC_NAV,
      }),
      {
        SUBDOMAIN_REDIRECT_APPS: 'pay',
        PAY_LEGACY_REDIRECT_STATUS: '307',
      }
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
  });
});
