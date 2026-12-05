import { describe, expect, it } from 'vitest';
import policy from './seo-policy.json';
import { PRIVATE_ROBOTS_HEADER, robotsForUrl } from './seo-robots';

const forms = policy.forms;
const robots = (url: string, options?: { noindex?: boolean }) =>
  robotsForUrl(forms, new URL(url), options);

describe('robots for a native Worker request', () => {
  it('indexes only the public allowlist on the canonical origin', () => {
    for (const path of ['/', '/en', '/vi/', '/f/abc', '/vi/f/abc'])
      expect(robots(`https://tuturuuu.com/forms${path}`), path).toBeNull();
  });

  it('keeps reserved and unlisted paths private', () => {
    for (const path of [
      '/api/v1/forms',
      '/login',
      '/vi/dashboard',
      '/en/embed/abc',
      '/f/abc/edit',
      '/settings',
    ])
      expect(robots(`https://tuturuuu.com/forms${path}`), path).toBe(
        PRIVATE_ROBOTS_HEADER
      );
  });

  it('keeps other hosts, staging and apps without a policy private', () => {
    for (const url of [
      'https://forms.tutur3u.com/',
      'https://forms.tuturuuu.com/',
      'https://tuturuuu.com/f/abc',
      'http://forms.tuturuuu.com/',
      'https://forms.tuturuuu.com.evil.test/',
    ])
      expect(robots(url), url).toBe(PRIVATE_ROBOTS_HEADER);
    expect(robots('https://tuturuuu.com/forms', { noindex: true })).toBe(
      PRIVATE_ROBOTS_HEADER
    );
    expect(robotsForUrl(null, new URL('https://x.tuturuuu.com/'))).toBe(
      PRIVATE_ROBOTS_HEADER
    );
    // An app with an empty allowlist is private everywhere.
    expect(
      robotsForUrl(policy.finance, new URL('https://finance.tuturuuu.com/'))
    ).toBe(PRIVATE_ROBOTS_HEADER);
  });
});

describe('encoded paths decode once before every check', () => {
  const at = (app: 'git' | 'storefront', path: string) => {
    const config = policy[app];
    const base = 'basePath' in config ? config.basePath : '';
    return robotsForUrl(config, new URL(`${config.origin}${base}${path}`));
  };

  it('only indexes Git repository paths under the apex mount', () => {
    expect(at('git', '/tutur3u/platform')).toBeNull();
    for (const address of [
      'https://git.tuturuuu.com/tutur3u/platform',
      'https://tuturuuu.com/tutur3u/platform',
    ]) {
      expect(robotsForUrl(policy.git, new URL(address))).toBe(
        PRIVATE_ROBOTS_HEADER
      );
    }
  });

  it('keeps encoded reserved names private, with or without a locale', () => {
    // `[^/]+/[^/]+` would index these once decoded, so the reserved check
    // must see the decoded name too.
    expect(at('git', '/auth/repo')).toBe(PRIVATE_ROBOTS_HEADER);
    for (const path of [
      '/%61uth/repo',
      '/%41uth/repo',
      '/AUTH/repo',
      '/Vi/Login',
      '/vi/%61uth/repo',
      '/en/%61%75%74%68/repo',
      '/%64ashboard/x',
      '/%2D/x',
    ])
      expect(at('git', path), path).toBe(PRIVATE_ROBOTS_HEADER);
    for (const path of ['/%6cogin', '/vi/%6cogin', '/%63art', '/%63heckout'])
      expect(at('storefront', path), path).toBe(PRIVATE_ROBOTS_HEADER);
  });

  it('fails private on malformed or ambiguous encodings', () => {
    for (const path of [
      '/tutur3u%2Fplatform',
      '/tutur3u%2fplatform',
      '/tutur3u%5Cplatform',
      '/%zz/repo',
      '/tutur3u/%E0%A4%A',
      '/%2561uth/repo',
      '/tutur3u/plat%2566orm',
    ])
      expect(at('git', path), path).toBe(PRIVATE_ROBOTS_HEADER);
  });

  it('treats a harmless encoding exactly like its decoded path', () => {
    expect(at('git', '/tutur3u/plat%66orm')).toBe(
      at('git', '/tutur3u/platform')
    );
    expect(at('git', '/tutur3u/platform')).toBeNull();
    expect(at('storefront', '/my%2Dshop')).toBeNull();
  });
});

describe('an app canonical at an apex mount', () => {
  const tools = (url: string) => robotsForUrl(policy.tools, new URL(url));

  it('indexes the public allowlist under the mount on the apex', () => {
    for (const path of ['/tools', '/tools/', '/tools/qr', '/tools/random'])
      expect(tools(`https://tuturuuu.com${path}`), path).toBeNull();
  });

  it('keeps the legacy subdomain, other mounts and private paths private', () => {
    for (const url of [
      'https://tools.tuturuuu.com/',
      'https://tools.tuturuuu.com/qr',
      'https://tuturuuu.com/qr',
      'https://tuturuuu.com/toolshed/qr',
      'https://tuturuuu.com/tools/api/build-info',
      'https://tuturuuu.com/tools/missing',
    ])
      expect(tools(url), url).toBe(PRIVATE_ROBOTS_HEADER);
  });
});
