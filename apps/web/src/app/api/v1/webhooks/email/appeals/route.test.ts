import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  readBindings: vi.fn(),
  verify: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock('@/lib/email-appeals/transport', () => ({
  readActiveAppealFeedbackBindings: state.readBindings,
}));
vi.mock('@/lib/ses-notifications/sns', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ses-notifications/sns')>()),
  createSnsVerifier: () => state.verify,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: state.createAdminClient,
}));

import { POST } from './route';

const topic = 'arn:aws:sns:ap-southeast-1:123456789012:appeal-feedback';
const deliver = (body: string) =>
  POST(
    new Request('https://tuturuuu.com/api/v1/webhooks/email/appeals', {
      method: 'POST',
      body,
    })
  );
const notification = (TopicArn: string) =>
  JSON.stringify({
    Type: 'Notification',
    MessageId: 'sns-delivery-event',
    TopicArn,
    Message: '{}',
    Timestamp: '2026-11-09T12:00:00.000Z',
    SignatureVersion: '2',
    Signature: 'signature',
    SigningCertURL:
      'https://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-fixture.pem',
  });

describe('appeal feedback webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('EMAIL_APPEAL_FEEDBACK_TOPIC_ARNS', topic);
    state.readBindings.mockResolvedValue([]);
    state.verify.mockResolvedValue('invalid');
  });

  it.each([
    ['a malformed body', 'not json', 400],
    ['a topic outside the allowlist', notification(`${topic}-other`), 403],
    ['a forged signature', notification(topic), 401],
  ])('reads no bindings for %s', async (_case, body, status) => {
    expect((await deliver(body)).status).toBe(status);
    expect(state.readBindings).not.toHaveBeenCalled();
    expect(state.createAdminClient).not.toHaveBeenCalled();
  });

  it('reads bindings once the signature is verified', async () => {
    state.verify.mockResolvedValue('valid');
    expect((await deliver(notification(topic))).status).toBe(503);
    expect(state.readBindings).toHaveBeenCalledTimes(1);
  });
});
