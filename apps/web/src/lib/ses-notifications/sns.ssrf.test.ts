// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: vi.fn(),
  getRedisClient: vi.fn(),
}));

import { fetchSigningCertificate } from './runtime';
import {
  createSnsVerifier,
  type SigningCertificate,
  type SnsEnvelope,
  trustedSubscribeUrl,
} from './sns';

const TOPIC = 'arn:aws:sns:ap-southeast-1:123456789012:ses-events';
const CERT_URL =
  'https://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0123456789abcdef.pem';
const NOW = Date.parse('2026-11-11T03:00:00.000Z');

function baseEnvelope(overrides: Partial<SnsEnvelope> = {}): SnsEnvelope {
  return {
    Type: 'Notification',
    MessageId: 'sns-msg-1',
    TopicArn: TOPIC,
    Message: '{"notificationType":"Bounce"}',
    Timestamp: '2026-11-11T02:59:00.000Z',
    SignatureVersion: '2',
    Signature: 'AAAA',
    SigningCertURL: CERT_URL,
    ...overrides,
  };
}

describe('SES/SNS webhook destination and bounds regressions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    'https://127.0.0.1/SimpleNotificationService-0123.pem',
    'https://169.254.169.254/SimpleNotificationService-0123.pem',
    'https://10.0.0.1/SimpleNotificationService-0123.pem',
    'https://0.0.0.0/SimpleNotificationService-0123.pem',
    'https://2130706433/SimpleNotificationService-0123.pem',
    'https://0x7f000001/SimpleNotificationService-0123.pem',
    'https://0177.0.0.1/SimpleNotificationService-0123.pem',
    'https://127.1/SimpleNotificationService-0123.pem',
    'https://[::1]/SimpleNotificationService-0123.pem',
    'https://[::ffff:7f00:1]/SimpleNotificationService-0123.pem',
    'https://localhost/SimpleNotificationService-0123.pem',
    'https://sns.ap-southeast-1.amazonaws.com./SimpleNotificationService-0123.pem',
    'https://user:pass@sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0123.pem',
    'https://sns.ap-southeast-1.amazonaws.com:8443/SimpleNotificationService-0123.pem',
    'https://sns.ap-southeast-1.amazonaws.com:0/SimpleNotificationService-0123.pem',
    'https://snѕ.ap-southeast-1.amazonaws.com/SimpleNotificationService-0123.pem',
    'http://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0123.pem',
    'HTTP://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0123.pem',
    'file:///SimpleNotificationService-0123.pem',
    'ftp://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0123.pem',
    'gopher://127.0.0.1:70/_1',
    'javascript:alert(1)',
  ])('refuses untrusted SigningCertURL %s before fetching', async (url) => {
    const fetchCertificate = vi.fn(async () => 'PEM');
    const verify = createSnsVerifier({
      fetchCertificate,
      parseCertificate: () => ({}) as SigningCertificate,
      now: () => NOW,
    });

    await expect(verify(baseEnvelope({ SigningCertURL: url }))).resolves.toBe(
      'invalid'
    );
    expect(fetchCertificate).not.toHaveBeenCalled();
  });

  it.each([
    `https://127.0.0.1/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `https://169.254.169.254/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `https://2130706433/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `https://[::1]/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `https://user:pass@sns.ap-southeast-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `https://sns.ap-southeast-1.amazonaws.com:8443/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `https://sns.ap-southeast-1.amazonaws.com./?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
    `file:///?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(TOPIC)}&Token=abc`,
  ])('refuses untrusted SubscribeURL %s', (SubscribeURL) => {
    expect(
      trustedSubscribeUrl(
        baseEnvelope({
          Type: 'SubscriptionConfirmation',
          SubscribeURL,
          Token: 'abc',
        })
      )
    ).toBeNull();
  });

  it('bounds fetchSigningCertificate stream reads to 16 KiB and cancels oversized streams', async () => {
    const cancel = vi.fn().mockResolvedValue(undefined);
    let reads = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads <= 4) {
            controller.enqueue(new Uint8Array(16 * 1024 + 1));
          } else {
            controller.close();
          }
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const fetchSpy = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(
      fetchSigningCertificate(new URL(CERT_URL))
    ).resolves.toBeNull();

    expect(timeoutSpy).toHaveBeenCalledWith(5_000);
    expect(fetchSpy).toHaveBeenCalledWith(
      new URL(CERT_URL),
      expect.objectContaining({ redirect: 'manual' })
    );
    expect(reads).toBe(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('refuses redirects and accepts valid PEM certificates within 16 KiB', async () => {
    const validPem =
      '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/' },
          })
        )
        .mockResolvedValueOnce(new Response(validPem, { status: 200 }))
    );

    await expect(
      fetchSigningCertificate(new URL(CERT_URL))
    ).resolves.toBeNull();
    await expect(fetchSigningCertificate(new URL(CERT_URL))).resolves.toBe(
      validPem
    );
  });
});
