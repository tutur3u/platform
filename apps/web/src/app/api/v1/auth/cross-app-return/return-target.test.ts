import { afterEach, describe, expect, it, vi } from 'vitest';
import { mapConfiguredUrlToApp } from './return-target';

vi.mock('@/lib/app-coordination/external-apps', () => ({
  getExternalAppByReturnUrl: vi.fn(async () => null),
}));

const apex = 'https://tuturuuu.com';
const viaCallback = (nextUrl: string) =>
  `${apex}/worlds/verify-token?${new URLSearchParams({ nextUrl })}`;

afterEach(() => vi.unstubAllEnvs());

function withMounts(mounts: string) {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', mounts);
}

describe('the Worlds apex return without an active mount', () => {
  it.each([
    [`${apex}/worlds`, `${apex}/worlds`],
    [`${apex}/worlds/explore?booth=3`, `${apex}/worlds/explore?booth=3`],
    [viaCallback('/worlds/explore?lang=vi'), `${apex}/worlds/explore?lang=vi`],
  ])('accepts %s', (returnUrl, canonicalReturnUrl) => {
    withMounts('');
    expect(mapConfiguredUrlToApp(returnUrl)).toMatchObject({
      canonicalReturnUrl,
      targetApp: 'worlds',
      verifyTokenPath: '/worlds/verify-token',
    });
  });

  it.each([
    'https://evil.com/worlds',
    'https://tuturuuu.com.evil.com/worlds',
    'https://tuturuuu.com@evil.com/worlds',
    'http://tuturuuu.com/worlds',
    'ftp://tuturuuu.com/worlds',
    'javascript:alert(1)//tuturuuu.com/worlds',
    '//evil.com/worlds',
    `${apex}//evil.com/worlds`,
    `${apex}\\@evil.com/worlds`,
    `${apex}/worldsX`,
    `${apex}/worlds-team`,
  ])('never hands Worlds a token for %s', (returnUrl) => {
    withMounts('');
    const target = mapConfiguredUrlToApp(returnUrl);
    expect(target?.targetApp).not.toBe('worlds');
    expect(target?.verifyTokenPath).toBeUndefined();
  });

  it.each([
    'https://user@tuturuuu.com/worlds',
    'https://user:secret@tuturuuu.com/worlds',
    `${apex}/worlds/%2f%2fevil.com`,
    `${apex}/worlds/%5cevil.com`,
    `${apex}/worlds//evil.com`,
    viaCallback('https://evil.com/worlds'),
    viaCallback('//evil.com/worlds'),
    viaCallback('/worlds//evil.com'),
    viaCallback('/worlds\\evil.com'),
    viaCallback('/worlds/%2f%2fevil.com'),
    viaCallback('/worlds/../admin'),
    viaCallback('/worldsX'),
    viaCallback('/worlds/other'),
    viaCallback('/worlds/explore/other'),
  ])('refuses %s', (returnUrl) => {
    withMounts('');
    expect(mapConfiguredUrlToApp(returnUrl)).toBeNull();
  });

  it.each([
    'https://tasks.tuturuuu.com/verify-token?nextUrl=%2F',
    'https://mind.tuturuuu.com/verify-token',
    'https://tuturuuu.com/settings',
    'https://tuturuuu.com/worldsX',
    'https://evil.com/verify-token',
  ])('leaves the return of another address alone: %s', (returnUrl) => {
    withMounts('');
    const without = mapConfiguredUrlToApp(returnUrl);
    withMounts('worlds');
    expect(mapConfiguredUrlToApp(returnUrl)).toEqual(without);
    expect(without?.targetApp).not.toBe('worlds');
  });

  it('still returns to a mounted app without a handoff token', () => {
    withMounts('tasks');
    expect(
      mapConfiguredUrlToApp(`${apex}/tasks/verify-token?nextUrl=%2Fboards`)
    ).toMatchObject({
      requiresToken: false,
      targetApp: 'tasks',
    });
  });
});
