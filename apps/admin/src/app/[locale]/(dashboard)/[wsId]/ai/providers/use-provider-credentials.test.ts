import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import {
  getCredentialErrorKind,
  getOutcomeFeedbackKind,
} from './use-provider-credentials';

function result(
  outcome: Parameters<typeof getOutcomeFeedbackKind>[0]['outcome']
) {
  return { epoch: 1, outcome, replayed: false, revision: 1, secretRevision: 1 };
}

describe('provider credential feedback', () => {
  it('maps HTTP failures to typed error kinds', () => {
    const kind = (status: number) =>
      getCredentialErrorKind(new InternalApiError('failed', status));
    expect(kind(409)).toBe('conflict');
    expect(kind(412)).toBe('conflict');
    expect(kind(401)).toBe('forbidden');
    expect(kind(403)).toBe('forbidden');
    expect(kind(400)).toBe('invalid');
    expect(kind(422)).toBe('invalid');
    expect(kind(429)).toBe('rate_limited');
    expect(kind(503)).toBe('unavailable');
    expect(kind(500)).toBe('generic');
    expect(getCredentialErrorKind(new Error('network'))).toBe('generic');
  });

  it('treats only a success outcome as applied', () => {
    expect(getOutcomeFeedbackKind(result('success'))).toBeNull();
    expect(getOutcomeFeedbackKind(result('rejected'))).toBe('rejected');
    expect(getOutcomeFeedbackKind(result('unavailable'))).toBe('unavailable');
    expect(getOutcomeFeedbackKind(result('unknown'))).toBe('unknown_outcome');
  });
});
