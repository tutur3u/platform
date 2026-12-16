import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GITHUB_API_VERSION } from '@/constants/common';
import { buildGitHubHeaders, GITHUB_USER_AGENT } from './headers';
import type { GitRepository } from './types';

const mocks = vi.hoisted(() => ({
  getInstallationToken: vi.fn(),
}));

vi.mock('server-only', () => ({}));

vi.mock('./credentials', () => ({
  getInstallationToken: mocks.getInstallationToken,
}));

import { githubRequest } from './api';

const repository: GitRepository = {
  archived: false,
  defaultBranch: 'main',
  description: null,
  enabled: true,
  githubRepositoryId: 536_896_722,
  homepageUrl: null,
  id: 'bootstrap-tutur3u-platform',
  name: 'platform',
  owner: 'tutur3u',
  visibility: 'public',
};

describe('GitHub API headers', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    mocks.getInstallationToken.mockResolvedValue(null);
  });

  it('always includes User-Agent, Accept, and API version headers', () => {
    expect(buildGitHubHeaders()).toEqual({
      Accept: 'application/vnd.github+json',
      'User-Agent': GITHUB_USER_AGENT,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    });

    expect(
      buildGitHubHeaders({
        accept: 'application/vnd.github.raw+json',
        token: 'ghs_fixture',
      })
    ).toEqual({
      Accept: 'application/vnd.github.raw+json',
      Authorization: 'Bearer ghs_fixture',
      'User-Agent': GITHUB_USER_AGENT,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    });
  });

  it('sends User-Agent on githubRequest calls so Cloudflare Workers fetches are not rejected with 403', async () => {
    const fetchMock = vi.fn(async (_input: URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (!headers.get('user-agent')?.trim()) {
        return new Response(
          'Request forbidden by administrative rules. Please make sure your request has a User-Agent header',
          { status: 403 }
        );
      }
      return new Response(JSON.stringify({ id: 536_896_722 }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubRequest<{ id: number }>({ path: '', repository })
    ).resolves.toEqual({ id: 536_896_722 });

    expect(fetchMock).toHaveBeenCalledOnce();
    const sentHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(sentHeaders.get('user-agent')).toBe(GITHUB_USER_AGENT);
  });
});
