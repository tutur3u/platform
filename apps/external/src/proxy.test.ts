import { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const guard = vi.hoisted(() => vi.fn(async () => null));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: guard,
}));

import { proxy } from './proxy';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe('SR-263 SDK storage demo admission', () => {
  it.each(['production', 'test'])(
    'denies storage requests in %s before consulting the SDK',
    async (mode) => {
      vi.stubEnv('NODE_ENV', mode);
      expect(
        (await proxy(new NextRequest('http://localhost/api/storage/delete')))
          .status
      ).toBe(403);
      expect(guard).not.toHaveBeenCalled();
    }
  );
  it('retains the development demo rate limit', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(
      (await proxy(new NextRequest('http://localhost/api/storage/list'))).status
    ).toBe(200);
    expect(guard).toHaveBeenCalledOnce();
  });
});

describe('mounted navigation targets', () => {
  const apex = (path: string, basePath?: string) =>
    new NextRequest(`https://tuturuuu.com${path}`, {
      nextConfig: basePath ? { basePath } : undefined,
    } as ConstructorParameters<typeof NextRequest>[1]);

  it.each([
    ['/external/sdk', undefined],
    ['/external/sdk/smoke', undefined],
    ['/external/supabase', undefined],
    ['/external/%73upabase', undefined],
    ['/external/sdk', '/external'],
    ['/external/supabase', '/external'],
    ['/external/api/storage/list', '/external'],
  ])('refuses %s (basePath %s) on the apex', async (path, basePath) => {
    const response = await proxy(apex(path, basePath));
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(guard).not.toHaveBeenCalled();
  });

  it.each([
    ['/external', undefined],
    ['/external/ai', undefined],
    ['/external/types', '/external'],
    ['/external/ui', '/external'],
  ])('lets %s (basePath %s) through on the apex', async (path, basePath) => {
    expect((await proxy(apex(path, basePath))).status).toBe(200);
  });

  it('leaves the subdomain unchanged', async () => {
    expect(
      (await proxy(new NextRequest('https://external.tuturuuu.com/sdk'))).status
    ).toBe(200);
  });
});
