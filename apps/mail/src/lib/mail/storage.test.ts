import { afterEach, describe, expect, it, vi } from 'vitest';

const capturedConfigs: unknown[] = [];

vi.mock('@aws-sdk/client-s3', () => ({
  DeleteObjectCommand: class {},
  GetObjectCommand: class {},
  PutObjectCommand: class {},
  S3Client: class {
    constructor(config: unknown) {
      capturedConfigs.push(config);
    }
  },
}));

import { createLegacyS3Client, getMailR2BucketName } from './storage';

describe('mail storage client config', () => {
  afterEach(() => {
    capturedConfigs.length = 0;
    vi.unstubAllEnvs();
  });

  it('passes region: undefined instead of empty string when region env vars are blank', () => {
    vi.stubEnv('MAIL_SES_REGION', '   ');
    vi.stubEnv('AWS_REGION', '  ');
    vi.stubEnv('AWS_ACCESS_KEY_ID', '  ');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', '  ');

    createLegacyS3Client();

    expect(capturedConfigs).toEqual([{ region: undefined }]);
  });

  it('trims legacy S3 region and env credentials when configured', () => {
    vi.stubEnv('MAIL_SES_REGION', ' us-east-1 ');
    vi.stubEnv('AWS_ACCESS_KEY_ID', ' ak ');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', ' sk ');
    vi.stubEnv('AWS_SESSION_TOKEN', ' tok ');

    createLegacyS3Client();

    expect(capturedConfigs).toEqual([
      {
        credentials: {
          accessKeyId: 'ak',
          secretAccessKey: 'sk',
          sessionToken: 'tok',
        },
        region: 'us-east-1',
      },
    ]);
  });

  it('trims and falls back cleanly for R2 bucket name', () => {
    vi.stubEnv('MAIL_R2_BUCKET_NAME', '   ');
    vi.stubEnv('MAIL_R2_BUCKET', ' tuturuuu-mail ');

    expect(getMailR2BucketName()).toBe('tuturuuu-mail');
  });
});
