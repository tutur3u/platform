import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { platformWorkspaceUrl, proxyAppUrl } from './proxy-app-url';

const based = (url: string) =>
  new NextRequest(url, { nextConfig: { basePath: '/tasks' } });

describe('proxyAppUrl', () => {
  it('is the identity at the origin root', () => {
    const request = new NextRequest('https://tasks.tuturuuu.com/en/a?x=1');

    expect(proxyAppUrl(request, '/vi/personal/tasks?y=2').href).toBe(
      'https://tasks.tuturuuu.com/vi/personal/tasks?y=2'
    );
  });

  it('prefixes the basePath and replaces the query', () => {
    const request = based('https://tuturuuu.com/tasks/en/a?x=1');

    expect(proxyAppUrl(request, '/vi/personal/tasks').href).toBe(
      'https://tuturuuu.com/tasks/vi/personal/tasks'
    );
    expect(proxyAppUrl(request, '/?y=2').href).toBe(
      'https://tuturuuu.com/tasks?y=2'
    );
  });

  it('does not prefix a path that already carries the base', () => {
    const request = based('https://tuturuuu.com/tasks/en/a');

    expect(proxyAppUrl(request, '/tasks/en/personal/tasks?y=2').href).toBe(
      'https://tuturuuu.com/tasks/en/personal/tasks?y=2'
    );
    expect(proxyAppUrl(request, '/tasks').href).toBe(
      'https://tuturuuu.com/tasks'
    );
    expect(proxyAppUrl(request, '/tasksx/a').href).toBe(
      'https://tuturuuu.com/tasks/tasksx/a'
    );
  });

  it('does not carry the request trailing slash', () => {
    const request = based('https://tuturuuu.com/tasks/?retry=1');

    expect(proxyAppUrl(request, '/en/personal/tasks').href).toBe(
      'https://tuturuuu.com/tasks/en/personal/tasks'
    );
  });

  it.each([
    '//evil.example/x?y=1',
    '/.//evil.example/x',
    'https://evil.example/x',
  ])('never leaves the request origin for %s', (path) => {
    expect(
      proxyAppUrl(based('https://tuturuuu.com/tasks/en/a'), path).origin
    ).toBe('https://tuturuuu.com');
    expect(
      proxyAppUrl(new NextRequest('https://tasks.tuturuuu.com/en/a'), path)
        .origin
    ).toBe('https://tasks.tuturuuu.com');
  });
});

describe('platformWorkspaceUrl', () => {
  const platform = 'https://tuturuuu.com/configured-base';

  it.each([
    '//example.test/workspace',
    '/.//example.test/workspace',
    '/%2e/%2fexample.test/workspace',
    '///example.test/workspace',
    '/\\example.test/workspace',
    '/%2Fexample.test/workspace',
    '/%5cexample.test/workspace',
    '/%252fexample.test/workspace',
    '//user@example.test/workspace',
    '/\r\n/workspace',
    '/%0D%0a/workspace',
  ])('rejects ambiguous workspace pathname %j', (pathname) => {
    expect(platformWorkspaceUrl(platform, pathname, '')).toBeNull();
  });

  it.each(['?value=\r\n', '?value=%0d%0a'])(
    'rejects line breaks in search %j',
    (search) => {
      expect(
        platformWorkspaceUrl(platform, '/en/team/settings', search)
      ).toBeNull();
    }
  );

  it('preserves the workspace path and query on the platform origin', () => {
    expect(
      platformWorkspaceUrl(
        platform,
        '/vi/team/settings/@member',
        '?q=a%2Fb&view=list'
      )?.href
    ).toBe('https://tuturuuu.com/vi/team/settings/@member?q=a%2Fb&view=list');
  });
});
