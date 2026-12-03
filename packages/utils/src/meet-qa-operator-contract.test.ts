import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createMeetQaServiceAuthorization,
  verifyMeetQaServiceAuthorization,
} from './meet-qa-operator-contract';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, createHmac: vi.fn(actual.createHmac) };
});

describe('Meet QA service authorization', () => {
  it.each(['', ' \t\n'])(
    'rejects a blank service secret before HMAC',
    (secret) => {
      const token = 'ttr_app_header.payload.signature';
      const now = 1_800_000_000_000;
      const ticket = createMeetQaServiceAuthorization(
        token,
        'service-fixture',
        now
      );
      vi.mocked(createHmac).mockClear();

      expect(verifyMeetQaServiceAuthorization(ticket, secret, now)).toBeNull();
      expect(() =>
        createMeetQaServiceAuthorization(token, secret, now)
      ).toThrow('Meet QA service authorization requires a secret');
      expect(createHmac).not.toHaveBeenCalled();
    }
  );
});
