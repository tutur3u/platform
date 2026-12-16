import { readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { HTTPClient } from '@polar-sh/sdk/lib/http';
import { ClientSDK } from '@polar-sh/sdk/lib/sdks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPolarClient as createBrowserPolarClient } from './client';
import { createPolarClient } from './server';
import {
  createVersionedPolarHttpClient,
  POLAR_API_VERSION,
  POLAR_VERSION_HEADER,
  VersionedPolar,
} from './version';

const captured: Request[] = [];

const stubPolarFetch = () => {
  captured.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push(new Request(input, init));
      return new Response(
        JSON.stringify({ error: 'ResourceNotFound', detail: 'stub' }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      );
    })
  );
};

const settle = (promise: Promise<unknown>) => promise.catch(() => undefined);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Polar API version pin', () => {
  it('pins the newest stable API version', () => {
    expect(POLAR_API_VERSION).toBe('2026-10');
    expect(POLAR_VERSION_HEADER).toBe('Polar-Version');
  });

  it('sends the version on every server client request', async () => {
    stubPolarFetch();
    const polar = createPolarClient({
      accessToken: 'polar_oat_test',
      environment: 'sandbox',
    });

    await settle(polar.products.get({ id: 'prod_test' }));
    await settle(
      polar.checkouts.create({
        products: ['prod_test'],
        externalCustomerId: 'ws_test',
      })
    );
    await settle(polar.subscriptions.get({ id: 'sub_test' }));
    await settle(polar.customers.getStateExternal({ externalId: 'ws_test' }));
    await settle(
      polar.subscriptions.update({
        id: 'sub_test',
        subscriptionUpdate: { cancelAtPeriodEnd: true },
      })
    );
    await settle(polar.customers.delete({ id: 'cus_test' }));
    await settle(
      polar.customerPortal.orders.list(
        { customerSession: 'polar_cst_test' },
        {}
      )
    );

    expect(captured.map((request) => request.method)).toEqual([
      'GET',
      'POST',
      'GET',
      'GET',
      'PATCH',
      'DELETE',
      'GET',
    ]);
    for (const request of captured) {
      expect(new URL(request.url).hostname).toBe('sandbox-api.polar.sh');
      expect(request.headers.get(POLAR_VERSION_HEADER)).toBe(POLAR_API_VERSION);
    }
  });

  it('sends the version from the production client too', async () => {
    stubPolarFetch();
    const polar = createPolarClient({
      accessToken: 'polar_oat_test',
      environment: 'production',
    });

    await settle(polar.orders.get({ id: 'order_test' }));

    expect(captured).toHaveLength(1);
    expect(new URL(captured[0]!.url).hostname).toBe('api.polar.sh');
    expect(captured[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(
      POLAR_API_VERSION
    );
  });

  it('sends the version from the token-less browser client', async () => {
    stubPolarFetch();
    const polar = createBrowserPolarClient();

    await settle(polar.products.get({ id: 'prod_test' }));

    expect(captured).toHaveLength(1);
    expect(captured[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(
      POLAR_API_VERSION
    );
  });

  it.each([
    ['GET', 'https://api.polar.sh/v1/products/'],
    ['POST', 'https://sandbox-api.polar.sh/v1/checkouts/'],
    ['PATCH', 'https://api.polar.sh/v1/subscriptions/sub_test'],
    ['DELETE', 'https://api.polar.sh/v1/customers/cus_test'],
    ['GET', 'https://api.polar.sh/v1/customer-portal/orders/'],
  ])('stamps the version on %s %s', async (method, url) => {
    const seen: Request[] = [];
    const client = createVersionedPolarHttpClient({
      fetcher: async (input) => {
        seen.push(input as Request);
        return new Response(null, { status: 204 });
      },
    });

    await client.request(
      new Request(url, {
        method,
        headers: { authorization: 'Bearer polar_oat_test' },
      })
    );

    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(url);
    expect(seen[0]!.method).toBe(method);
    expect(seen[0]!.headers.get('authorization')).toBe('Bearer polar_oat_test');
    expect(seen[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(POLAR_API_VERSION);
  });

  it('keeps the pin when a caller passes its own HTTP client', async () => {
    stubPolarFetch();
    const polar = new VersionedPolar({
      accessToken: 'polar_oat_test',
      httpClient: new HTTPClient(),
    });

    await settle(polar.products.get({ id: 'prod_test' }));

    expect(captured[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(
      POLAR_API_VERSION
    );
  });

  it('keeps the pin on a client built from an instance constructor', async () => {
    stubPolarFetch();
    const Client = createPolarClient({ accessToken: 'polar_oat_test' })
      .constructor as typeof VersionedPolar;

    await settle(
      new Client({ accessToken: 'polar_oat_test' }).products.get({
        id: 'prod_test',
      })
    );

    expect(captured[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(
      POLAR_API_VERSION
    );
  });

  type ProductsGet = {
    products: {
      get: (
        request: { id: string },
        options?: { headers?: HeadersInit }
      ) => Promise<unknown>;
    };
  };
  type ProductsResource = ProductsGet['products'];
  const Parent = Object.getPrototypeOf(VersionedPolar) as new (
    options: object
  ) => ProductsGet;

  it.each<[string, () => Promise<unknown>]>([
    [
      'the unversioned parent class',
      () =>
        new Parent({ accessToken: 'polar_oat_test' }).products.get({
          id: 'prod_test',
        }),
    ],
    [
      'the parent class with its own HTTP client',
      () =>
        new Parent({
          accessToken: 'polar_oat_test',
          httpClient: new HTTPClient(),
        }).products.get({ id: 'prod_test' }),
    ],
    [
      'the parent class with a per-request version header',
      () =>
        new Parent({ accessToken: 'polar_oat_test' }).products.get(
          { id: 'prod_test' },
          { headers: { [POLAR_VERSION_HEADER]: '2027-01' } }
        ),
    ],
    [
      'a sub-resource constructor',
      () => {
        const Products = createPolarClient({ accessToken: 'polar_oat_test' })
          .products.constructor as new (options: object) => ProductsResource;
        return new Products({ accessToken: 'polar_oat_test' }).get({
          id: 'prod_test',
        });
      },
    ],
  ])('pins requests from a client built by reflection: %s', async (_, send) => {
    stubPolarFetch();

    await settle(send());

    expect(captured).toHaveLength(1);
    expect(captured[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(
      POLAR_API_VERSION
    );
  });

  it('exports no unversioned client class from any payment polar module', async () => {
    // next/index.ts needs the Next.js runtime; version-guard.test.ts pins its
    // exports to Webhooks alone.
    const modules = (
      readdirSync(__dirname, { recursive: true, encoding: 'utf8' }) as string[]
    )
      .map((file) => file.split(sep).join('/'))
      .filter(
        (file) =>
          file.endsWith('.ts') &&
          !file.endsWith('.test.ts') &&
          !file.startsWith('next/')
      );
    expect(modules).toEqual(
      expect.arrayContaining(['index.ts', 'server.ts', 'version.ts'])
    );
    for (const path of modules) {
      const exports: Record<string, unknown> = await import(
        join(__dirname, path)
      );
      for (const [name, value] of Object.entries(exports)) {
        const isSdkClient =
          typeof value === 'function' &&
          (value === ClientSDK || value.prototype instanceof ClientSDK);
        if (isSdkClient)
          expect(`${path}#${name}`).toBe('version.ts#VersionedPolar');
      }
    }
  });

  it('overrides a caller-supplied version header', async () => {
    const seen: Request[] = [];
    const client = createVersionedPolarHttpClient({
      fetcher: async (input) => {
        seen.push(input as Request);
        return new Response(null, { status: 204 });
      },
    });

    await client.request(
      new Request('https://api.polar.sh/v1/products/', {
        headers: { [POLAR_VERSION_HEADER]: '2027-01' },
      })
    );

    expect(seen[0]!.headers.get(POLAR_VERSION_HEADER)).toBe(POLAR_API_VERSION);
  });
});
