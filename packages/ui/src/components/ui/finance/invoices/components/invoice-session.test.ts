import { describe, expect, it } from 'vitest';
import {
  classifyInvoiceCreateFailure,
  isSessionExpiredRequestError,
} from './invoice-session';

const withStatus = (status: number) =>
  Object.assign(new Error(`Internal API request failed: ${status}`), {
    status,
  });

describe('invoice create failure triage', () => {
  it('treats only a 401 as an ended session', () => {
    expect(isSessionExpiredRequestError(withStatus(401))).toBe(true);
    expect(isSessionExpiredRequestError(withStatus(403))).toBe(false);
    expect(isSessionExpiredRequestError(new Error('no status'))).toBe(false);
    expect(isSessionExpiredRequestError(null)).toBe(false);
  });

  it('says "not saved" only for a 401 the proxy wrote before the handler', () => {
    const proxy401 = Object.assign(withStatus(401), {
      guardReason: 'app-session-unauthenticated',
    });
    const assurance401 = Object.assign(withStatus(401), {
      guardReason: 'auth-assurance-unauthenticated',
    });
    expect(classifyInvoiceCreateFailure(proxy401)).toBe('session');
    expect(classifyInvoiceCreateFailure(assurance401)).toBe('session');
    // The handler's own 401, or another guard's: it may have run.
    expect(classifyInvoiceCreateFailure(withStatus(401))).toBe('unknown');
    expect(
      classifyInvoiceCreateFailure(
        Object.assign(withStatus(401), { guardReason: 'proxy-rate-limited' })
      )
    ).toBe('unknown');
  });

  it('never calls a possibly saved invoice a plain failure', () => {
    for (const status of [400, 403, 404, 409, 422, 429])
      expect(classifyInvoiceCreateFailure(withStatus(status))).toBe('rejected');
    for (const error of [
      new TypeError('Failed to fetch'),
      new DOMException('The operation was aborted.', 'AbortError'),
      withStatus(408),
      withStatus(500),
      withStatus(502),
      withStatus(503),
      withStatus(504),
      'string error',
      undefined,
    ])
      expect(classifyInvoiceCreateFailure(error)).toBe('unknown');
  });
});
