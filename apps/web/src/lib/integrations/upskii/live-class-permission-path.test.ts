// @vitest-environment node
import {
  getRedirectUrl,
  unstable_getResponseFromNextConfig,
} from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import {
  createUpskiiLiveClassPermissionRedirects,
  upskiiLiveClassPermissionPath,
} from './live-class-permission-path';

const LINK_ID = '11111111-1111-4111-8111-111111111111';
const nextConfig = {
  async redirects() {
    return createUpskiiLiveClassPermissionRedirects();
  },
};

describe('Upskii live-class permission path', () => {
  it('builds the localized canonical path', () => {
    expect(upskiiLiveClassPermissionPath('en', LINK_ID)).toBe(
      `/integrations/upskii/live-class-permission?link=${LINK_ID}`
    );
    expect(upskiiLiveClassPermissionPath('vi', LINK_ID)).toBe(
      `/vi/integrations/upskii/live-class-permission?link=${LINK_ID}`
    );
  });

  it.each([
    [
      '/upskii/live-class-permission',
      '/integrations/upskii/live-class-permission',
    ],
    [
      '/vi/upskii/live-class-permission',
      '/vi/integrations/upskii/live-class-permission',
    ],
    [
      '/en/upskii/live-class-permission',
      '/en/integrations/upskii/live-class-permission',
    ],
  ])('permanently redirects %s with its query', async (source, target) => {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://tuturuuu.com${source}?link=${LINK_ID}&step=workspace`,
      nextConfig,
    });
    expect(response.status).toBe(308);
    const redirectUrl = getRedirectUrl(response);
    if (redirectUrl === null) throw new Error('Expected a redirect');
    const location = new URL(redirectUrl);
    expect(location.origin).toBe('https://tuturuuu.com');
    expect(location.pathname).toBe(target);
    expect(location.searchParams.get('link')).toBe(LINK_ID);
    expect(location.searchParams.get('step')).toBe('workspace');
  });

  it('leaves the canonical path and other Upskii paths alone', async () => {
    for (const path of [
      '/integrations/upskii/live-class-permission',
      '/upskii',
      '/upskii/live-class-permission/extra',
    ]) {
      const response = await unstable_getResponseFromNextConfig({
        url: `https://tuturuuu.com${path}?link=${LINK_ID}`,
        nextConfig,
      });
      expect(getRedirectUrl(response), path).toBeNull();
    }
  });
});
