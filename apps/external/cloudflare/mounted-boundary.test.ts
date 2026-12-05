import { describe, expect, it } from 'vitest';
import { mountedBoundary } from './mounted-boundary';

const mounts = { mountHosts: ['tuturuuu.com'], basePath: '/external' };
const credentials = {
  cookie:
    'sb-ref-auth-token=base64-eyJ9; __Host-ttr_session=opaque; tuturuuu_web_pkce=verifier; NEXT_LOCALE=vi',
  authorization: 'Bearer access-token',
  'x-forwarded-for': '203.0.113.7',
};
const at = (url: string) => new Request(url, { headers: credentials });

describe('External mounted boundary', () => {
  it('passes subdomain requests through unchanged', () => {
    const request = at('https://external.tuturuuu.com/supabase');
    expect(mountedBoundary(request, mounts)).toBe(request);
  });

  const publicAssets = new Set(['/robots.txt', '/file.svg']);

  it.each([
    '/external',
    '/external/',
    '/external/ai',
    '/external/ai/',
    '/external/masonry',
    '/external/types',
    '/external/ui',
    '/external/api/build-info',
    '/external/assets/index-D01pyPNg.js',
    '/external/_serverFn/eyJmaWxlIjoiLi4ifQ',
    '/external/robots.txt',
    '/external/file.svg',
    '/external/favicon.ico',
  ])('strips every credential from listed %s', (path) => {
    const admitted = mountedBoundary(
      at(`https://tuturuuu.com${path}`),
      mounts,
      publicAssets
    );
    expect(admitted).toBeInstanceOf(Request);
    const headers = (admitted as Request).headers;
    expect(headers.get('cookie')).toBeNull();
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('x-forwarded-for')).toBe('203.0.113.7');
  });

  it.each([
    '/external/supabase',
    '/external/supabase/',
    '/external/supabase/x',
    '/external//supabase',
    '/external/Supabase',
    '/external/%73upabase',
    '/external/supabase.rsc',
    '/external/supabase;x',
    '/external/supabase%2Fx',
    '/external/supabasey',
    '/external/%E0%A4%A',
    '/external/sdk',
    '/external/sdk/smoke',
    '/external/api',
    '/external/api/',
    '/external/api/storage/list',
    '/external/api/storage/upload',
    '/external/api/storage/delete',
    '/external/api/storage/share',
    '/external/api/storage/share-batch',
    '/external/api/storage/analytics',
    '/external/api/storage/download/demo/x.html',
    '/external/api/build-info/x',
    '/external/AI',
    '/external//ai',
    '/external/ai.rsc',
    '/external/unknown',
    '/external/assets',
    '/external/_serverFn',
    '/externalx',
    '/',
  ])('answers 404 for unlisted %s', async (path) => {
    const response = mountedBoundary(
      at(`https://tuturuuu.com${path}`),
      mounts,
      publicAssets
    );
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(404);
    expect((response as Response).headers.get('set-cookie')).toBeNull();
  });

  it('keeps the staging profile, which mounts nowhere, root-only', () => {
    const request = at('https://tuturuuu.com/external/supabase');
    expect(
      mountedBoundary(request, { mountHosts: [], basePath: '/external' })
    ).toBe(request);
  });
});
