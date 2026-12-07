import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ calls: [] as Request[] }));

// The TanStack handler stands in for the app: any request that reaches it
// is a server function that ran.
vi.mock('@tanstack/react-start/server-entry', () => ({
  default: {
    fetch: async (request: Request) => {
      mocks.calls.push(request);
      return new Response('{"dayPlan":{}}', {
        headers: { 'content-type': 'application/json' },
      });
    },
  },
}));
vi.mock('./activity-object', () => ({ RoadmapActivity: class {} }));

const { default: worker } = await import('./worker');
const fetchWorker = worker.fetch as unknown as (
  request: Request
) => Promise<Response>;

const SERVER_FN = 'https://tuturuuu.com/roadmap/_serverFn/day-plan';
type HeaderSet = Record<string, string>;
const call = (headers: HeaderSet, url = SERVER_FN) =>
  fetchWorker(
    new Request(url, {
      headers: { cookie: 'sb-x-auth-token=synthetic', ...headers },
    })
  );

beforeEach(() => {
  mocks.calls = [];
});

describe('roadmap Worker server-function origin check', () => {
  it('refuses a call from anywhere but a roadmap page, before the app runs', async () => {
    const foreign: HeaderSet[] = [
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-site': 'none' },
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { referer: 'https://mail.tuturuuu.com/' },
    ];
    for (const headers of foreign) {
      const response = await call(headers);
      expect(response.status, JSON.stringify(headers)).toBe(403);
      expect(response.headers.get('cache-control')).toBe('private,no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('cross-origin-resource-policy')).toBe(
        'same-origin'
      );
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }
    expect(mocks.calls).toEqual([]);
  });

  it('serves a same-origin call, or one without origin headers', async () => {
    const own: HeaderSet[] = [
      { 'sec-fetch-site': 'same-origin' },
      { origin: 'https://tuturuuu.com' },
      { referer: 'https://tuturuuu.com/roadmap/day-plan' },
      {},
    ];
    for (const headers of own) {
      const response = await call(headers);
      expect(response.status, JSON.stringify(headers)).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private,no-store');
    }
    expect(mocks.calls).toHaveLength(4);
  });

  it('still opens the staff page from a link on another site', async () => {
    const response = await call(
      { 'sec-fetch-site': 'cross-site' },
      'https://tuturuuu.com/roadmap/day-plan'
    );
    expect(response.status).toBe(200);
    expect(mocks.calls).toHaveLength(1);
  });
});
