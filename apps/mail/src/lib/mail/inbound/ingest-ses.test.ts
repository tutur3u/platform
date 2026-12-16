import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ingestSesNotification } from './ingest';
import type { SesNotification } from './types';

const mocks = vi.hoisted(() => ({
  createAdmin: vi.fn(),
  delivered: vi.fn(),
  upsert: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdmin,
}));
vi.mock('../groups/delivery', () => ({ deliverGroupMessage: mocks.delivered }));
vi.mock('@aws-sdk/client-s3', () => ({
  GetObjectCommand: class {},
  S3Client: class {
    async send() {
      return {
        Body: {
          transformToString: async () =>
            'From: sender@example.test\r\nTo: visible-fixture@tuturuuu.com\r\nSubject: Fixture\r\n\r\nMail',
        },
      };
    }
  },
}));

const jobId = '12345678-1234-4234-8234-123456789abc';
const envelopeRecipient = 'envelope-fixture@tuturuuu.com';
const visibleRecipient = 'visible-fixture@tuturuuu.com';
const withheldRecipient = 'withheld-fixture@tuturuuu.com';

const notification = (recipients?: string[]): SesNotification => ({
  mail: { messageId: 'message-fixture', destination: [visibleRecipient] },
  receipt: {
    action: { bucketName: 'mail-fixture', objectKey: 'source' },
    recipients,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.delivered.mockResolvedValue({ imported: 1, status: 'imported' });
  mocks.rpc.mockImplementation(async (name, args) => {
    if (name === 'mail_mailbox_readable_counts') {
      const ids = (args?.p_mailbox_ids as string[]) ?? [];
      return {
        data: ids.map((id) => ({
          mailbox_id: id,
          readable_manager_count: 1,
          readable_member_count: 1,
          readable_owner_count: 1,
        })),
        error: null,
      };
    }
    if (name === 'find_confirmed_readable_user_by_email') {
      return { data: [], error: null };
    }
    return {
      data:
        args?.p_email === withheldRecipient
          ? { managed: true, mailbox: null }
          : { managed: false },
      error: null,
    };
  });
  mocks.createAdmin.mockResolvedValue({
    schema: () => ({
      rpc: mocks.rpc,
      from: (table: string) => {
        const filters: Record<string, string> = {};
        const query = {
          eq(column: string, value: string) {
            filters[column] = value;
            return query;
          },
          select: () => query,
          update: () => query,
          upsert(row: unknown) {
            mocks.upsert(table, row);
            return query;
          },
          async single() {
            return {
              data: { id: table === 'mail_inbound_jobs' ? jobId : 'raw' },
              error: null,
            };
          },
          async maybeSingle() {
            return {
              data:
                table === 'mail_domains'
                  ? { id: 'domain' }
                  : table === 'mail_mailboxes'
                    ? {
                        address: filters.address,
                        id: filters.address,
                        status: 'active',
                        type: 'personal',
                      }
                    : null,
              error: null,
            };
          },
        };
        return query;
      },
    }),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SES envelope routing', () => {
  it('routes only the normalized envelope recipients and preserves display headers', async () => {
    await expect(
      ingestSesNotification(
        notification([envelopeRecipient.toUpperCase(), envelopeRecipient])
      )
    ).resolves.toEqual({ imported: 1, status: 'imported' });
    expect(mocks.upsert).toHaveBeenCalledWith(
      'mail_inbound_jobs',
      expect.objectContaining({ receipt_recipients: [envelopeRecipient] })
    );
    expect(mocks.delivered).toHaveBeenCalledTimes(1);
    expect(mocks.delivered.mock.calls[0]?.[0]).toMatchObject({
      delivery: { envelopeTo: envelopeRecipient },
      mailbox: { id: envelopeRecipient },
      parsed: { to: [{ address: visibleRecipient }] },
    });
  });

  it('quarantines a notification without envelope recipients', async () => {
    await expect(ingestSesNotification(notification())).resolves.toEqual({
      imported: 0,
      status: 'quarantined',
    });
    expect(mocks.delivered).not.toHaveBeenCalled();
  });

  it('logs a withheld route without data from the recipient and delivers the other recipient', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(
      ingestSesNotification(
        notification([withheldRecipient, envelopeRecipient])
      )
    ).resolves.toEqual({ imported: 1, status: 'imported' });
    expect(mocks.delivered).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[mail] SES recipient route unavailable',
      { jobId }
    );
  });
});
