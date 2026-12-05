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

  it.each([
    '/external',
    '/external/',
    '/external/ai',
    '/external/api/build-info',
    '/external/supabasey',
  ])('strips every credential from mounted %s', (path) => {
    const admitted = mountedBoundary(at(`https://tuturuuu.com${path}`), mounts);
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
    '/external/%E0%A4%A',
  ])('answers 404 for the root-only page at %s', async (path) => {
    const response = mountedBoundary(at(`https://tuturuuu.com${path}`), mounts);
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
