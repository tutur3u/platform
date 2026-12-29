import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuditRecord } from '../email-audit';
import { EmailService } from '../email-service';
import { BlacklistChecker } from '../protection/blacklist-checker';

const providerSend = vi.hoisted(() => vi.fn());

// Mocks
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  isIPBlocked: vi.fn(async () => null),
  blockIP: vi.fn(async () => undefined),
}));

vi.mock('../email-audit', () => ({
  createAuditRecord: vi.fn(async () => 'audit-1'),
  updateAuditRecord: vi.fn(async () => undefined),
  logEmailAbuseEvent: vi.fn(async () => undefined),
}));

vi.mock('../protection/index', () => ({
  EmailRateLimiter: class {
    checkRateLimits = vi.fn(async () => ({ allowed: true }));
    checkRecipientLimits = vi.fn(async () => new Map());
    incrementCounters = vi.fn(async () => undefined);
  },
  BlacklistChecker: class {
    checkEmails = vi.fn(async () => ({ allowed: [], blocked: [] }));
  },
}));

vi.mock('../providers/ses', () => ({
  SESEmailProvider: class {
    name = 'ses';
    validateCredentials = vi.fn(async () => true);
    send = providerSend;
  },
}));

describe('EmailService', () => {
  const defaultConfig = {
    provider: 'ses' as const,
    credentials: {
      type: 'ses' as const,
      region: 'us-east-1',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
    },
    defaultSource: { name: 'Test', email: 'test@example.com' },
    devMode: false,
  };

  const defaultMetadata = {
    wsId: 'ws-1',
    userId: 'user-1',
    templateType: 'test',
  };

  let service: EmailService;
  const originalSendProductionEmail = process.env.SEND_PRODUCTION_EMAIL;

  beforeEach(() => {
    vi.clearAllMocks();
    providerSend
      .mockReset()
      .mockResolvedValue({ success: true, messageId: 'sent-123' });
    if (originalSendProductionEmail === undefined) {
      delete process.env.SEND_PRODUCTION_EMAIL;
    } else {
      process.env.SEND_PRODUCTION_EMAIL = originalSendProductionEmail;
    }
    service = new EmailService(defaultConfig);
    service.setSupabaseClient({} as any);
  });

  describe('Constructor & Factory Methods', () => {
    it('should throw error for unknown provider', () => {
      expect(() => {
        new EmailService({ ...defaultConfig, provider: 'unknown' as any });
      }).toThrow('Unknown email provider');
    });

    it('should throw error for invalid SES credentials', () => {
      expect(() => {
        new EmailService({
          ...defaultConfig,
          provider: 'ses',
          credentials: { type: 'sendgrid' } as any,
        });
      }).toThrow('Invalid credentials type');
    });

    it('create() factory should work', () => {
      const instance = EmailService.create(
        defaultConfig.credentials,
        defaultConfig.defaultSource
      );
      expect(instance).toBeInstanceOf(EmailService);
    });

    it('create() factory should throw on unknown credential type', () => {
      expect(() => {
        EmailService.create(
          { type: 'unknown' as any, apiKey: 'key' },
          defaultConfig.defaultSource
        );
      }).toThrow('Unknown credentials type');
    });
  });

  it.each(['send', 'sendInternal'] as const)(
    'propagates classified unknown provider outcome through %s',
    async (method) => {
      Reflect.set(service, 'blacklistChecker', {
        checkEmails: async (emails: string[]) => ({
          allowed: emails,
          blocked: [],
        }),
      });
      providerSend.mockResolvedValue({
        success: false,
        deliveryOutcome: 'unknown',
        error:
          'Email delivery outcome is unknown. Check provider logs before retrying.',
      });
      const result = await service[method]({
        recipients: { to: ['synthetic@example.com'] },
        content: {
          html: '<p>Synthetic report</p>',
          subject: 'Synthetic report',
        },
        metadata: defaultMetadata,
      });
      expect(result).toMatchObject({
        success: false,
        deliveryOutcome: 'unknown',
      });
      expect(result.messageId).toBeUndefined();
      expect(providerSend).toHaveBeenCalledOnce();
    }
  );

  describe('authoritative suppression lookup', () => {
    const recipient = 'Synthetic@Example.com';
    const negative = {
      email: 'synthetic@example.com',
      is_blocked: false,
      has_workspace_grant: false,
      reason: null,
    };
    const unavailableCases = [
      ['RPC error', { data: [negative], error: { message: 'private detail' } }],
      ['null response', { data: null, error: null }],
      ['non-array response', { data: {}, error: null }],
      ['missing recipient', { data: [], error: null }],
      ['missing second recipient', { data: [negative], error: null }],
      ['duplicate recipient', { data: [negative, negative], error: null }],
      [
        'foreign recipient',
        { data: [{ ...negative, email: 'foreign@example.com' }], error: null },
      ],
      ['null row', { data: [null], error: null }],
      ['array row', { data: [[]], error: null }],
      ['missing email', { data: [{ is_blocked: false }], error: null }],
      [
        'non-boolean status',
        { data: [{ ...negative, is_blocked: 0 }], error: null },
      ],
      ['missing status', { data: [{ email: negative.email }], error: null }],
      [
        'malformed reason',
        { data: [{ ...negative, reason: {} }], error: null },
      ],
    ] as const;

    it.each(unavailableCases)(
      'stops before the provider for %s',
      async (name, response) => {
        const rpc = vi.fn().mockResolvedValue(response);
        service.setSupabaseClient({ rpc } as never);
        Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
        const to =
          name === 'missing second recipient'
            ? [recipient, 'another@example.com']
            : [recipient];
        await expect(
          service.send({
            recipients: { to },
            content: { subject: 'Synthetic', html: '<p>Synthetic</p>' },
            metadata: defaultMetadata,
          })
        ).rejects.toThrow(
          'Email suppression lookup unavailable. Try again later.'
        );
        expect(providerSend).not.toHaveBeenCalled();
      }
    );

    it('stops before the provider if the lookup throws', async () => {
      const rpc = vi.fn().mockRejectedValue(new Error('private detail'));
      service.setSupabaseClient({ rpc } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      await expect(
        service.send({
          recipients: { to: [recipient] },
          content: { subject: 'Synthetic', html: '<p>Synthetic</p>' },
          metadata: defaultMetadata,
        })
      ).rejects.toThrow(
        'Email suppression lookup unavailable. Try again later.'
      );
      expect(providerSend).not.toHaveBeenCalled();
    });

    it('sends only after an explicit complete negative lookup', async () => {
      const rpc = vi.fn().mockResolvedValue({ data: [negative], error: null });
      service.setSupabaseClient({ rpc } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      const result = await service.send({
        recipients: { to: [recipient, recipient.toLowerCase()] },
        content: { subject: 'Synthetic', html: '<p>Synthetic</p>' },
        metadata: defaultMetadata,
      });
      expect(result.success).toBe(true);
      expect(providerSend).toHaveBeenCalledOnce();
      expect(rpc).toHaveBeenCalledWith('email_appeal_block_statuses', {
        p_ws_id: 'ws-1',
        p_emails: ['synthetic@example.com'],
      });
    });

    it('keeps consented recipients blocked without a report router', async () => {
      service.setSupabaseClient({
        rpc: vi.fn().mockResolvedValue({
          data: [{ ...negative, has_workspace_grant: true }],
          error: null,
        }),
      } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      const result = await service.send({
        recipients: { to: [recipient] },
        content: { subject: 'Report', html: '<p>Report</p>' },
        metadata: defaultMetadata,
      });
      expect(result.success).toBe(false);
      expect(providerSend).not.toHaveBeenCalled();
    });

    it('sends a consented recipient only through the injected report route', async () => {
      service.setSupabaseClient({
        rpc: vi.fn().mockResolvedValue({
          data: [{ ...negative, has_workspace_grant: true }],
          error: null,
        }),
      } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      const route = vi.fn(async () => ({
        success: false,
        deliveryOutcome: 'unknown' as const,
      }));
      service.setAppealReportRouter(route);
      const result = await service.send({
        recipients: { to: [recipient] },
        content: { subject: 'Report', html: '<p>Report</p>' },
        metadata: defaultMetadata,
      });
      expect(result.deliveryOutcome).toBe('unknown');
      expect(route).toHaveBeenCalledTimes(1);
      expect(providerSend).not.toHaveBeenCalled();
    });

    it('keeps consented recipients behind the report route for internal sends', async () => {
      service.setSupabaseClient({
        rpc: vi.fn().mockResolvedValue({
          data: [{ ...negative, has_workspace_grant: true }],
          error: null,
        }),
      } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      const unrouted = await service.sendInternal({
        recipients: { to: [recipient] },
        content: { subject: 'Report', html: '<p>Report</p>' },
        metadata: defaultMetadata,
      });
      expect(unrouted.success).toBe(false);
      expect(providerSend).not.toHaveBeenCalled();
      const route = vi.fn(async () => ({
        success: false,
        deliveryOutcome: 'unknown' as const,
      }));
      service.setAppealReportRouter(route);
      const routed = await service.sendInternal({
        recipients: { to: [recipient] },
        content: { subject: 'Report', html: '<p>Report</p>' },
        metadata: defaultMetadata,
      });
      expect(routed.deliveryOutcome).toBe('unknown');
      expect(route).toHaveBeenCalledTimes(1);
      expect(providerSend).not.toHaveBeenCalled();
    });

    it('preserves suppression lookup before the appeal migration is deployed', async () => {
      const rpc = vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
        .mockResolvedValueOnce({
          data: [{ ...negative, is_blocked: true }],
          error: null,
        });
      service.setSupabaseClient({ rpc } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      const result = await service.send({
        recipients: { to: [recipient] },
        content: { subject: 'Synthetic', html: '<p>Synthetic</p>' },
        metadata: defaultMetadata,
      });
      expect(result.success).toBe(false);
      expect(providerSend).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenNthCalledWith(2, 'get_email_block_statuses', {
        p_emails: [recipient.toLowerCase()],
      });
    });

    it('blocks known suppression for all original recipient spellings', async () => {
      service.setSupabaseClient({
        rpc: vi.fn().mockResolvedValue({
          data: [{ ...negative, is_blocked: true }],
          error: null,
        }),
      } as never);
      Reflect.set(service, 'blacklistChecker', new BlacklistChecker());
      const result = await service.send({
        recipients: { to: [recipient, recipient.toLowerCase()] },
        content: { subject: 'Synthetic', html: '<p>Synthetic</p>' },
        metadata: defaultMetadata,
      });
      expect(result.success).toBe(false);
      expect(result.blockedRecipients?.map((item) => item.email)).toEqual([
        recipient,
        recipient.toLowerCase(),
      ]);
      expect(providerSend).not.toHaveBeenCalled();
    });

    it.each([null, 0, 'false', undefined])(
      'rejects a non-boolean single-recipient response %s',
      async (data) => {
        const checker = new BlacklistChecker();
        await expect(
          checker.checkSingle(recipient, {
            rpc: vi.fn().mockResolvedValue({ data, error: null }),
          } as never)
        ).rejects.toThrow(
          'Email suppression lookup unavailable. Try again later.'
        );
      }
    );

    it('preserves explicit single-recipient allow and block outcomes', async () => {
      const checker = new BlacklistChecker();
      const rpc = vi
        .fn()
        .mockResolvedValueOnce({ data: false, error: null })
        .mockResolvedValueOnce({ data: true, error: null });
      expect(await checker.checkSingle(recipient, { rpc } as never)).toEqual({
        allowed: true,
      });
      expect(await checker.checkSingle(recipient, { rpc } as never)).toEqual({
        allowed: false,
        reason: 'Email is blacklisted',
      });
    });
  });

  describe('send()', () => {
    it('does not contact the provider after the delivery claim is released', async () => {
      const refund = vi.fn(async () => undefined);
      Reflect.set(service, 'rateLimiter', {
        checkRateLimits: vi.fn(async () => ({ allowed: true })),
        checkRecipientLimits: vi.fn(async () => new Map()),
        reserveLessonDelivery: vi.fn(async () => ({ allowed: true, refund })),
      });
      Reflect.set(service, 'blacklistChecker', {
        checkEmails: async (emails: string[]) => ({
          allowed: emails,
          blocked: [],
        }),
      });

      const beforeProviderSend = vi.fn(async () => false);
      const result = await service.send(
        {
          recipients: { to: ['lesson@example.test'] },
          content: {
            subject: 'Lesson',
            html: '<p>Lesson notes</p>',
            text: 'Lesson notes',
          },
          metadata: { ...defaultMetadata, templateType: 'user-group-post' },
        },
        { beforeProviderSend }
      );

      expect(result.success).toBe(false);
      expect(beforeProviderSend).toHaveBeenCalledOnce();
      expect(providerSend).not.toHaveBeenCalled();
      expect(refund).toHaveBeenCalledOnce();
    });

    it.each(['rejected', 'unknown', 'accepted'] as const)(
      'refunds lesson capacity only on a definite rejection (%s)',
      async (deliveryOutcome) => {
        const refund = vi.fn(async () => undefined);
        const incrementCounters = vi.fn();
        Reflect.set(service, 'rateLimiter', {
          checkRateLimits: vi.fn(async () => ({ allowed: true })),
          checkRecipientLimits: vi.fn(async () => new Map()),
          incrementCounters,
          reserveLessonDelivery: vi.fn(async () => ({ allowed: true, refund })),
        });
        Reflect.set(service, 'blacklistChecker', {
          checkEmails: async (emails: string[]) => ({
            allowed: emails,
            blocked: [],
          }),
        });
        providerSend.mockResolvedValue({
          success: deliveryOutcome === 'accepted',
          deliveryOutcome,
        });

        await service.send({
          recipients: { to: ['lesson@example.test'] },
          content: {
            subject: 'Lesson',
            html: '<p>Lesson notes</p>',
            text: 'Lesson notes',
          },
          metadata: { ...defaultMetadata, templateType: 'user-group-post' },
        });

        expect(providerSend).toHaveBeenCalledOnce();
        expect(incrementCounters).not.toHaveBeenCalled();
        expect(refund).toHaveBeenCalledTimes(
          deliveryOutcome === 'rejected' ? 1 : 0
        );
      }
    );

    it('should fail if no recipients', async () => {
      const result = await service.send({
        recipients: { to: [] },
        content: { subject: 'Hi', text: 'Body', html: '<p>Body</p>' },
        metadata: defaultMetadata,
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('No recipients specified');
    });

    it.each(['send', 'sendInternal'] as const)(
      'logs counts and audit ID when %s skips delivery in DEV_MODE',
      async (method) => {
        delete process.env.SEND_PRODUCTION_EMAIL;
        const devService = new EmailService({
          ...defaultConfig,
          devMode: true,
        });
        devService.setSupabaseClient({} as any);
        Reflect.set(devService, 'blacklistChecker', {
          checkEmails: async (emails: string[]) => ({
            allowed: emails,
            blocked: [],
          }),
        });
        const auditId = '12345678-1234-1234-1234-123456789abc';
        vi.mocked(createAuditRecord).mockResolvedValueOnce(auditId);
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
          const result = await devService[method]({
            recipients: {
              to: ['to@example.test'],
              cc: ['cc@example.test'],
              bcc: ['bcc@example.test'],
            },
            content: {
              subject: 'Private subject',
              text: 'Private body',
              html: '<p>Private body</p>',
            },
            metadata: defaultMetadata,
          });
          expect(result).toMatchObject({
            success: true,
            messageId: 'dev-mode-skip',
            auditId,
          });
          expect(providerSend).not.toHaveBeenCalled();
          const mode = method === 'send' ? 'DEV_MODE' : 'DEV_MODE (internal)';
          expect(log.mock.calls).toEqual([
            [
              `[EmailService] ${mode} - email logged but NOT sent:`,
              {
                toCount: 1,
                ccCount: 1,
                bccCount: 1,
                auditId,
              },
            ],
          ]);
        } finally {
          log.mockRestore();
        }
      }
    );

    it('should send real email in DEV_MODE when SEND_PRODUCTION_EMAIL=true', async () => {
      process.env.SEND_PRODUCTION_EMAIL = 'true';

      const devService = new EmailService({ ...defaultConfig, devMode: true });
      devService.setSupabaseClient({} as any);
      (devService as any).blacklistChecker = {
        checkEmails: vi.fn(async (emails) => ({
          allowed: emails,
          blocked: [],
        })),
      };

      const sendSpy = vi.spyOn((devService as any).provider, 'send');

      const result = await devService.send({
        recipients: { to: ['test@example.com'] },
        content: { subject: 'Hi', text: 'Body', html: '<p>Body</p>' },
        metadata: defaultMetadata,
      });

      expect(result.success).toBe(true);
      expect(result.messageId).toBe('sent-123');
      expect(sendSpy).toHaveBeenCalledOnce();
    });

    it.each(['ip', 'workspace', 'reservation'])(
      'classifies a %s limit before dispatch',
      async (kind) => {
        if (kind === 'ip') {
          const { isIPBlocked } =
            await import('@tuturuuu/utils/abuse-protection');
          vi.mocked(isIPBlocked).mockResolvedValueOnce({
            expiresAt: new Date(Date.now() + 60000),
            blockLevel: 1,
            reason: 'manual',
            id: 'block',
            blockedAt: new Date(),
          });
        } else if (kind === 'reservation') {
          Reflect.set(service, 'blacklistChecker', {
            checkEmails: async (allowed: string[]) => ({
              allowed,
              blocked: [],
            }),
          });
          Reflect.set(service, 'rateLimiter', {
            checkRateLimits: async () => ({ allowed: true }),
            checkRecipientLimits: async () => new Map(),
            reserveLessonDelivery: async () => ({
              allowed: false,
              rateLimit: { allowed: false, reason: 'limit' },
            }),
          });
        } else {
          Reflect.set(service, 'rateLimiter', {
            checkRateLimits: async () => ({ allowed: false, reason: 'limit' }),
          });
        }
        const result = await service.send({
          recipients: { to: ['bound@example.test'] },
          content: { subject: 'Synthetic', html: '<p>Test</p>' },
          metadata:
            kind === 'reservation'
              ? { ...defaultMetadata, templateType: 'user-group-post' }
              : { ...defaultMetadata, ipAddress: '192.0.2.1' },
        });
        expect(result.rateLimitInfo?.allowed).toBe(false);
        expect(providerSend).not.toHaveBeenCalled();
        expect(result.deliveryOutcome).toBe('rejected');
      }
    );
    it('should handle all recipients blocked', async () => {
      // Mock blacklist checker to block everyone
      (service as any).blacklistChecker = {
        checkEmails: vi.fn(async () => ({
          allowed: [],
          blocked: [{ email: 'blocked@example.com', reason: 'spam' }],
        })),
      };

      const result = await service.send({
        recipients: { to: ['blocked@example.com'] },
        content: { subject: 'Hi', text: 'Body', html: '<p>Body</p>' },
        metadata: defaultMetadata,
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('All recipients blocked');
      expect(result.blockedRecipients).toHaveLength(1);
      expect(providerSend).not.toHaveBeenCalled();
      expect(result.deliveryOutcome).toBe('rejected');
    });
  });

  describe('sendInternal()', () => {
    it('should send internal email without rate limits', async () => {
      const result = await service.sendInternal({
        recipients: { to: ['internal@example.com'] },
        content: {
          subject: 'Alert',
          text: 'System Down',
          html: '<p>System Down</p>',
        },
        metadata: defaultMetadata,
      });

      expect(result.success).toBe(true);
      // Rate limiter should NOT be called for sendInternal (except maybe internally if implementation changed, but based on code it skips it)
      // Actually, sendInternal skips rateLimiter.checkRateLimits
    });

    it('should fail if no recipients', async () => {
      const result = await service.sendInternal({
        recipients: { to: [] },
        content: { subject: 'Hi', text: 'Body', html: '<p>Body</p>' },
        metadata: defaultMetadata,
      });
      expect(result.success).toBe(false);
      expect(result.error).toBe('No recipients specified');
    });

    it('should send internal email in DEV_MODE when SEND_PRODUCTION_EMAIL=true', async () => {
      process.env.SEND_PRODUCTION_EMAIL = 'true';

      const devService = new EmailService({ ...defaultConfig, devMode: true });
      devService.setSupabaseClient({} as any);
      (devService as any).blacklistChecker = {
        checkEmails: vi.fn(async (emails) => ({
          allowed: emails,
          blocked: [],
        })),
      };

      const sendSpy = vi.spyOn((devService as any).provider, 'send');

      const result = await devService.sendInternal({
        recipients: { to: ['internal@example.com'] },
        content: {
          subject: 'Alert',
          text: 'System Down',
          html: '<p>System Down</p>',
        },
        metadata: defaultMetadata,
      });

      expect(result.success).toBe(true);
      expect(result.messageId).toBe('sent-123');
      expect(sendSpy).toHaveBeenCalledOnce();
    });
  });
});
