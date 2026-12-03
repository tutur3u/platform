import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import { docsErrorDetail } from './error-reason';

const api = (status: number, code?: string) =>
  new InternalApiError('fixture', status, code);

describe('docsErrorDetail', () => {
  it.each([
    [401, 'sign_in', null],
    [403, 'forbidden', null],
    [404, 'not_found', 'HTTP · 404'],
    [429, 'rate_limited', 'HTTP · 429'],
    [400, 'unknown', 'HTTP · 400'],
  ] as const)('maps HTTP %i to %s', (status, reason, reference) => {
    expect(docsErrorDetail(api(status), true)).toEqual({ reason, reference });
  });

  it('keeps the server code so a 503 is reportable', () => {
    expect(docsErrorDetail(api(503, 'DOCS_STORAGE_UNAVAILABLE'), true)).toEqual(
      { reason: 'server', reference: 'DOCS_STORAGE_UNAVAILABLE · 503' }
    );
  });

  it('reports offline only when the request never reached a server', () => {
    expect(docsErrorDetail(new TypeError('Failed to fetch'), true).reason).toBe(
      'offline'
    );
    expect(docsErrorDetail(new Error('boom'), false).reason).toBe('offline');
    expect(docsErrorDetail(api(503), false).reason).toBe('server');
  });

  it('keeps an unexpected error message as the reference', () => {
    expect(docsErrorDetail(new Error('Docs room changed'), true)).toEqual({
      reason: 'unknown',
      reference: 'Docs room changed',
    });
  });
});
