import { beforeEach, describe, expect, it } from 'vitest';
import {
  resetReachabilityCacheForTests,
  verifyProductionMainReachability,
} from './github-reachability';
import type { GithubClaims } from './oidc';
import { opaqueRedirect, workerdFetch } from './workerd-fetch-test-support';

const S1 = 'a'.repeat(40);
const S2 = 'b'.repeat(40);
const OFF = '9'.repeat(40);
const TAG_OBJ = 'c'.repeat(40);

const baseClaims = (overrides: Partial<GithubClaims> = {}): GithubClaims => ({
  repository: 'tutur3u/platform',
  repository_id: '536896722',
  ref: `refs/tags/release/tools/${S1.slice(0, 12)}`,
  sha: S1,
  run_id: '100',
  run_attempt: '1',
  event_name: 'workflow_dispatch',
  job_workflow_ref: `tutur3u/platform/.github/workflows/serving-worker-publish.yaml@refs/tags/release/tools/${S1.slice(0, 12)}`,
  workflow_ref: `tutur3u/platform/.github/workflows/serving-workers-production.yaml@refs/tags/release/tools/${S1.slice(0, 12)}`,
  actor: 'bot',
  environment: 'cloudflare-release-production',
  ...overrides,
});

describe('server-side main reachability and release-tag verification', () => {
  beforeEach(() => {
    resetReachabilityCacheForTests();
  });

  it('accepts a release tag whose commit is an ancestor of or identical to heads/main (lightweight and annotated)', async () => {
    let calls = 0;
    const fetcher: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.endsWith(`/git/ref/tags/release/tools/${S1.slice(0, 12)}`)) {
        return Response.json({
          ref: `refs/tags/release/tools/${S1.slice(0, 12)}`,
          object: { type: 'commit', sha: S1 },
        });
      }
      if (url.endsWith(`/compare/${S1}...heads/main?per_page=1&page=2`)) {
        return Response.json({
          status: 'ahead',
          ahead_by: 1,
          behind_by: 0,
          total_commits: 1,
          base_commit: { sha: S1 },
          merge_base_commit: { sha: S1 },
          commits: [],
        });
      }
      return new Response('', { status: 404 });
    };
    expect(
      await verifyProductionMainReachability({
        claims: baseClaims(),
        fetcher,
        now: () => 1_000,
      })
    ).toEqual({ ok: true });
    expect(calls).toBe(2);

    // Cached within TTL: zero additional GitHub calls.
    expect(
      await verifyProductionMainReachability({
        claims: baseClaims(),
        fetcher,
        now: () => 2_000,
      })
    ).toEqual({ ok: true });
    expect(calls).toBe(2);

    resetReachabilityCacheForTests();
    const annotatedFetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith(`/git/ref/tags/release/tools/${S2.slice(0, 12)}`)) {
        return Response.json({
          ref: `refs/tags/release/tools/${S2.slice(0, 12)}`,
          object: { type: 'tag', sha: TAG_OBJ },
        });
      }
      if (url.endsWith(`/git/tags/${TAG_OBJ}`)) {
        return Response.json({ object: { type: 'commit', sha: S2 } });
      }
      if (url.endsWith(`/compare/${S2}...heads/main?per_page=1&page=2`)) {
        return Response.json({
          status: 'identical',
          ahead_by: 0,
          behind_by: 0,
          total_commits: 0,
          base_commit: { sha: S2 },
          merge_base_commit: { sha: S2 },
          commits: [],
        });
      }
      return new Response('', { status: 404 });
    };
    expect(
      await verifyProductionMainReachability({
        claims: baseClaims({
          ref: `refs/tags/release/tools/${S2.slice(0, 12)}`,
          sha: S2,
        }),
        fetcher: annotatedFetcher,
      })
    ).toEqual({ ok: true });
  });

  it('refuses a rogue tag pointing to an off-main commit or mismatched SHA', async () => {
    const offTag = `refs/tags/release/tools/${OFF.slice(0, 12)}`;
    const diverged = await verifyProductionMainReachability({
      claims: baseClaims({ ref: offTag, sha: OFF }),
      fetcher: async (input) => {
        const url = String(input);
        if (url.includes('/git/ref/tags/')) {
          return Response.json({
            ref: offTag,
            object: { type: 'commit', sha: OFF },
          });
        }
        return Response.json({
          status: 'diverged',
          ahead_by: 1,
          behind_by: 1,
          total_commits: 1,
          base_commit: { sha: OFF },
          merge_base_commit: { sha: S1 },
          commits: [],
        });
      },
    });
    expect(diverged.ok).toBe(false);

    const nonzeroBehind = await verifyProductionMainReachability({
      claims: baseClaims({ ref: offTag, sha: OFF }),
      fetcher: async (input) => {
        const url = String(input);
        if (url.includes('/git/ref/tags/')) {
          return Response.json({
            ref: offTag,
            object: { type: 'commit', sha: OFF },
          });
        }
        return Response.json({
          status: 'ahead',
          ahead_by: 1,
          behind_by: 1,
          total_commits: 1,
          base_commit: { sha: OFF },
          merge_base_commit: { sha: OFF },
          commits: [],
        });
      },
    });
    expect(nonzeroBehind.ok).toBe(false);

    const mismatchedTag = await verifyProductionMainReachability({
      claims: baseClaims(),
      fetcher: async (input) => {
        const url = String(input);
        if (url.includes('/git/ref/tags/')) {
          return Response.json({
            ref: `refs/tags/release/tools/${S1.slice(0, 12)}`,
            object: { type: 'commit', sha: OFF },
          });
        }
        return new Response('', { status: 404 });
      },
    });
    expect(mismatchedTag.ok).toBe(false);
  });

  it('fails closed on GitHub API errors and rate limits', async () => {
    const rateLimited = await verifyProductionMainReachability({
      claims: baseClaims({ ref: 'refs/heads/main' }),
      fetcher: async () => new Response('rate limited', { status: 403 }),
    });
    expect(rateLimited.ok).toBe(false);
  });

  it('runs under the Workers runtime fetch, which rejects redirect error', async () => {
    const fetcher = workerdFetch(async (input) => {
      const url = String(input);
      if (url.endsWith(`/git/ref/tags/release/tools/${S1.slice(0, 12)}`)) {
        return Response.json({
          ref: `refs/tags/release/tools/${S1.slice(0, 12)}`,
          object: { type: 'commit', sha: S1 },
        });
      }
      if (url.endsWith(`/compare/${S1}...heads/main?per_page=1&page=2`)) {
        return Response.json({
          status: 'identical',
          ahead_by: 0,
          behind_by: 0,
          total_commits: 0,
          base_commit: { sha: S1 },
          merge_base_commit: { sha: S1 },
          commits: [],
        });
      }
      return new Response('', { status: 404 });
    });
    expect(
      await verifyProductionMainReachability({
        claims: baseClaims(),
        fetcher,
        now: () => 1_000,
      })
    ).toEqual({ ok: true });
    expect(fetcher.redirectModes).toEqual(['manual', 'manual']);
  });

  it('fails closed on a redirect from GitHub and does not cache it', async () => {
    for (const answer of [
      () =>
        new Response(null, {
          status: 301,
          headers: { location: 'https://api.github.com/repositories/1/x' },
        }),
      () => new Response(null, { status: 302, headers: { location: '/x' } }),
      opaqueRedirect,
    ]) {
      resetReachabilityCacheForTests();
      let calls = 0;
      const fetcher = workerdFetch(async () => {
        calls += 1;
        return answer();
      });
      for (const now of [1_000, 2_000]) {
        expect(
          await verifyProductionMainReachability({
            claims: baseClaims(),
            fetcher,
            now: () => now,
          })
        ).toMatchObject({ ok: false, reason: 'GITHUB_API_REDIRECT' });
      }
      expect(calls).toBe(2);
    }
  });
});
