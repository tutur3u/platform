import { createSign, generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifySnsEnvelope } from './sns';
import type { SnsEnvelope } from './types';

const TEST_TOPIC_ARN =
  'arn:aws:sns:us-west-2:123456789012:tuturuuu-mail-inbound';
const TEST_CERT_URL =
  'https://sns.us-west-2.amazonaws.com/SimpleNotificationService-0123456789abcdef.pem';
const originalTopicArn = process.env.MAIL_SES_INBOUND_TOPIC_ARN;
const originalVerification = process.env.MAIL_SES_SNS_SIGNATURE_VERIFICATION;

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicKeyPem = publicKey
  .export({ format: 'pem', type: 'spki' })
  .toString();

function createSignedEnvelope(signingCertURL: string): SnsEnvelope {
  const envelope: SnsEnvelope = {
    Message: '{}',
    MessageId: 'sns-msg-1',
    Signature: '',
    SignatureVersion: '2',
    SigningCertURL: signingCertURL,
    Timestamp: '2026-05-28T15:00:00.000Z',
    TopicArn: TEST_TOPIC_ARN,
    Type: 'Notification',
  };
  const payload = [
    ['Message', envelope.Message],
    ['MessageId', envelope.MessageId],
    ['Timestamp', envelope.Timestamp],
    ['TopicArn', envelope.TopicArn],
    ['Type', envelope.Type],
  ]
    .map(([k, v]) => `${k}\n${v}\n`)
    .join('');
  const signer = createSign('RSA-SHA256');
  signer.update(payload, 'utf8');
  envelope.Signature = signer.sign(privateKey, 'base64');
  return envelope;
}

describe('mail inbound SNS signing certificate destination regressions', () => {
  beforeEach(() => {
    process.env.MAIL_SES_INBOUND_TOPIC_ARN = TEST_TOPIC_ARN;
    delete process.env.MAIL_SES_SNS_SIGNATURE_VERIFICATION;
  });

  afterEach(() => {
    if (originalTopicArn === undefined) {
      delete process.env.MAIL_SES_INBOUND_TOPIC_ARN;
    } else {
      process.env.MAIL_SES_INBOUND_TOPIC_ARN = originalTopicArn;
    }
    if (originalVerification === undefined) {
      delete process.env.MAIL_SES_SNS_SIGNATURE_VERIFICATION;
    } else {
      process.env.MAIL_SES_SNS_SIGNATURE_VERIFICATION = originalVerification;
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    // Private, loopback, link-local, unspecified, non-canonical IPv4, IPv6, mapped
    'https://127.0.0.1/SimpleNotificationService-abc.pem',
    'https://169.254.169.254/SimpleNotificationService-abc.pem',
    'https://10.0.0.1/SimpleNotificationService-abc.pem',
    'https://0.0.0.0/SimpleNotificationService-abc.pem',
    'https://2130706433/SimpleNotificationService-abc.pem',
    'https://0x7f000001/SimpleNotificationService-abc.pem',
    'https://0177.0.0.1/SimpleNotificationService-abc.pem',
    'https://127.1/SimpleNotificationService-abc.pem',
    'https://[::1]/SimpleNotificationService-abc.pem',
    'https://[::ffff:7f00:1]/SimpleNotificationService-abc.pem',
    'https://localhost/SimpleNotificationService-abc.pem',
    'https://sns.us-west-2.amazonaws.com./SimpleNotificationService-abc.pem',
    // Credentials, explicit port, IDN homograph, non-https schemes
    'https://user:pass@sns.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
    'https://user@sns.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
    'https://sns.us-west-2.amazonaws.com:8443/SimpleNotificationService-abc.pem',
    'https://sns.us-west-2.amazonaws.com:0/SimpleNotificationService-abc.pem',
    'https://snѕ.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
    'http://sns.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
    'HTTP://sns.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
    'file:///SimpleNotificationService-abc.pem',
    'ftp://sns.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
    'gopher://127.0.0.1:70/_1',
    'javascript:alert(1)',
  ])('refuses %s before calling fetch', async (url) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await expect(verifySnsEnvelope(createSignedEnvelope(url))).resolves.toBe(
      false
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts uppercase HTTPS scheme casing on the exact regional SNS origin with timeout signal', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    const fetchSpy = vi.fn(async () => new Response(publicKeyPem));
    vi.stubGlobal('fetch', fetchSpy);

    const upperSchemeUrl = TEST_CERT_URL.replace(/^https:/, 'HTTPS:');
    await expect(
      verifySnsEnvelope(createSignedEnvelope(upperSchemeUrl))
    ).resolves.toBe(true);

    expect(timeoutSpy).toHaveBeenCalledWith(5_000);
    expect(fetchSpy).toHaveBeenCalledWith(
      new URL(TEST_CERT_URL),
      expect.objectContaining({
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      })
    );
  });

  it('cancels and refuses oversized streaming certificate responses above 16 KiB', async () => {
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body))
    );

    await expect(
      verifySnsEnvelope(createSignedEnvelope(TEST_CERT_URL))
    ).resolves.toBe(false);
    expect(reads).toBe(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
