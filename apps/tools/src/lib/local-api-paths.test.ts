// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { matchRoute } from '@tuturuuu/start-bridge/route-match';
import { allowlistedRequestHeaders } from '@tuturuuu/start-bridge/api-forward';
import { describe, expect, it } from 'vitest';
import { isToolsLocalApiPath, TOOLS_LOCAL_API_PATHS } from './local-api-paths';

const root = resolve(__dirname, '../..');

describe('tools local api paths', () => {
  it('match the generated endpoint registry exactly', () => {
    const registry = readFileSync(
      resolve(root, 'src/start-bridge/api-registry.bridge.gen.ts'),
      'utf8'
    );
    const patterns = [...registry.matchAll(/pattern: "([^"]+)"/g)].map(
      (match) => match[1]
    );
    expect([...TOOLS_LOCAL_API_PATHS].sort()).toEqual(patterns.sort());
  });

  it.each([
    '/api/build-info',
    '/api/build-info/',
    '/api/build-info//',
    '/api//build-info',
    '//api/build-info',
    '/api///build-info/',
  ])('treats %s as local (fails closed)', (path) => {
    expect(isToolsLocalApiPath(path)).toBe(true);
  });

  it.each([
    '/api/v1/workspaces',
    '/api/build-info-x',
    '/api/build-info/extra',
    '/API/build-info',
    '/api/BUILD-INFO',
    '/api/build%2Dinfo',
    '/api/build%2Finfo',
    '/api/./build-info',
    '/api/%E0%A4%A',
    '/api/build-info/%',
    '/apix/build-info',
    '/api',
    '/',
  ])('treats %s as forwarded', (path) => {
    expect(isToolsLocalApiPath(path)).toBe(false);
  });

  it('classifies exactly like the dispatcher matcher', () => {
    for (const path of ['/api//build-info', '/api/build-info/', '/api/x']) {
      for (const pattern of TOOLS_LOCAL_API_PATHS)
        expect(isToolsLocalApiPath(path)).toBe(
          matchRoute(pattern, path) !== null
        );
    }
  });
});

describe('tools forwards only the caller own credentials', () => {
  it('drops forged assurance, verified-user and origin-proof headers', () => {
    const forwarded = allowlistedRequestHeaders(
      new Headers({
        authorization: 'Bearer synthetic-session',
        cookie: 'sb-x-auth-token=synthetic',
        'x-tuturuuu-auth-assurance': 'allowed',
        'x-tuturuuu-verified-user': 'synthetic-user',
        'x-tuturuuu-user-id': 'synthetic-user',
        'x-tuturuuu-aal': 'aal2',
        'x-tuturuuu-origin-auth': 'forged',
      })
    );
    expect([...forwarded.keys()].sort()).toEqual(['authorization', 'cookie']);
  });
});
