import { describe, expect, it, vi } from 'vitest';
import { createInboundMessage, resolveInboundMailbox } from './ingest';
import type { ParsedEmail } from './types';

describe('createInboundMessage', () => {
  it('deduplicates a second transport delivery by authoritative Message-ID', async () => {
    const existingMessage = {
      id: 'existing-message',
      internet_message_id: '<same-message@example.com>',
      provider: 'ses',
      provider_message_id: 'ses-delivery',
      thread_id: 'existing-thread',
    };
    const queries: Array<Array<[string, unknown]>> = [];
    const insert = vi.fn();
    const admin = {
      schema: vi.fn(() => ({
        from: vi.fn(() => {
          const filters: Array<[string, unknown]> = [];
          queries.push(filters);
          const builder = {
            eq(column: string, value: unknown) {
              filters.push([column, value]);
              return builder;
            },
            insert,
            async maybeSingle() {
              const searchesInternetMessage = filters.some(
                ([column]) => column === 'internet_message_id'
              );
              return {
                data: searchesInternetMessage ? existingMessage : null,
                error: null,
              };
            },
            select() {
              return builder;
            },
          };
          return builder;
        }),
      })),
    };
    const parsed: ParsedEmail = {
      attachments: [],
      bodyHtml: null,
      bodyText: 'same message',
      cc: [],
      from: { address: 'sender@example.com', displayName: null },
      headers: {},
      inReplyTo: null,
      internetMessageId: '<same-message@example.com>',
      references: [],
      subject: 'Same message',
      to: [{ address: 'phucvo@tuturuuu.com', displayName: null }],
    };

    const result = await createInboundMessage({
      admin,
      mailbox: { id: 'mailbox' },
      parsed,
      provider: 'cloudflare',
      providerMessageId: 'cloudflare-delivery',
      rawMessageId: 'cloudflare-raw',
    });

    expect(result).toBe(existingMessage);
    expect(queries).toHaveLength(2);
    expect(queries[1]).toContainEqual([
      'internet_message_id',
      '<same-message@example.com>',
    ]);
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('resolveInboundMailbox', () => {
  function adminWithRows(
    rows: Record<string, Record<string, unknown>[]>,
    rpc = vi.fn(async () => ({ data: { managed: false }, error: null }))
  ) {
    const from = (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const builder = {
        async limit() {
          return { data: [], error: null };
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        in(column: string, values: string[]) {
          filters.push([column, values]);
          return builder;
        },
        async maybeSingle() {
          const row = (rows[table] ?? []).find((candidate) =>
            filters.every(([column, value]) =>
              Array.isArray(value)
                ? value.includes(candidate[column])
                : candidate[column] === value
            )
          );
          return { data: row ?? null, error: null };
        },
        select() {
          return builder;
        },
      };
      return builder;
    };
    return { from, schema: () => ({ rpc, from }) };
  }

  const staffIngress = {
    mail_domains: [
      {
        id: 'ingress',
        catch_all_enabled: true,
        catch_all_mailbox_id: 'fallback',
      },
    ],
    mail_mailboxes: [
      { domain_id: 'canonical', id: 'fallback', status: 'active' },
    ],
  };

  it.each([true, false])(
    'withholds an ineligible managed staff address from catch-all (provision=%s)',
    async (provisionInternalUser) => {
      const rpc = vi.fn().mockResolvedValue({
        data: { managed: true, mailbox: null },
        error: null,
      });
      await expect(
        resolveInboundMailbox({
          admin: adminWithRows(staffIngress, rpc),
          canonicalDomainId: 'canonical',
          canonicalRecipient: 'Staff-Fixture@TUTURUUU.COM',
          ingressDomainId: 'ingress',
          provisionInternalUser,
        })
      ).resolves.toBeNull();
      expect(rpc).toHaveBeenCalledExactlyOnceWith('employee_inbound_mailbox', {
        p_email: 'staff-fixture@tuturuuu.com',
        p_domain_id: 'canonical',
      });
    }
  );

  it('routes an eligible managed staff address to its verified mailbox', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { managed: true, mailbox: { id: 'staff-mailbox' } },
      error: null,
    });
    await expect(
      resolveInboundMailbox({
        admin: adminWithRows(staffIngress, rpc),
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'staff-fixture@tuturuuu.com',
        ingressDomainId: 'ingress',
        provisionInternalUser: false,
      })
    ).resolves.toEqual({ mailbox: { id: 'staff-mailbox' }, route: 'exact' });
  });

  it('leaves catch-all enabled for an unmanaged address on the staff domain', async () => {
    await expect(
      resolveInboundMailbox({
        admin: adminWithRows(staffIngress),
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'unassigned-fixture@tuturuuu.com',
        ingressDomainId: 'ingress',
        provisionInternalUser: false,
      })
    ).resolves.toEqual({
      mailbox: staffIngress.mail_mailboxes[0],
      route: 'catch_all',
    });
  });

  it('does not deliver to an exact mailbox if managed identity lookup fails', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    await expect(
      resolveInboundMailbox({
        admin: adminWithRows(
          {
            ...staffIngress,
            mail_mailboxes: [
              {
                address: 'staff-fixture@tuturuuu.com',
                domain_id: 'canonical',
                id: 'exact',
                status: 'active',
              },
            ],
          },
          rpc
        ),
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'staff-fixture@tuturuuu.com',
        ingressDomainId: 'ingress',
      })
    ).rejects.toThrow('Failed to resolve managed inbound mailbox');
  });

  it('gives an active exact mailbox precedence over catch-all', async () => {
    const result = await resolveInboundMailbox({
      admin: adminWithRows({
        mail_domains: [
          {
            catch_all_domain_id: 'staff',
            catch_all_enabled: true,
            catch_all_mailbox_id: 'fallback',
            id: 'ingress',
          },
        ],
        mail_mailboxes: [
          {
            address: 'known@example.com',
            domain_id: 'canonical',
            id: 'exact',
            status: 'active',
          },
          { domain_id: 'staff', id: 'fallback', status: 'active' },
        ],
      }),
      canonicalDomainId: 'canonical',
      canonicalRecipient: 'known@example.com',
      ingressDomainId: 'ingress',
      provisionInternalUser: false,
    });

    expect(result).toMatchObject({ mailbox: { id: 'exact' }, route: 'exact' });
  });

  it('uses only an enabled active canonical catch-all target', async () => {
    const result = await resolveInboundMailbox({
      admin: adminWithRows({
        mail_domains: [
          {
            catch_all_enabled: true,
            catch_all_mailbox_id: 'fallback',
            id: 'ingress',
          },
        ],
        mail_mailboxes: [
          { domain_id: 'canonical', id: 'fallback', status: 'active' },
        ],
      }),
      canonicalDomainId: 'canonical',
      canonicalRecipient: 'unknown@example.com',
      ingressDomainId: 'ingress',
      provisionInternalUser: false,
    });

    expect(result).toMatchObject({
      mailbox: { id: 'fallback' },
      route: 'catch_all',
    });
  });

  it.each([
    ['staff', { mailbox: { id: 'fallback' }, route: 'catch_all' }],
    ['foreign', null],
  ])(
    'applies the configured catch-all boundary to %s mailboxes',
    async (domain, expected) => {
      const result = await resolveInboundMailbox({
        admin: adminWithRows({
          mail_domains: [
            {
              id: 'reviewer',
              catch_all_domain_id: 'staff',
              catch_all_enabled: true,
              catch_all_mailbox_id: 'fallback',
            },
          ],
          mail_mailboxes: [
            { domain_id: domain, id: 'fallback', status: 'active' },
          ],
        }),
        canonicalDomainId: 'reviewer',
        canonicalRecipient: 'unmatched@tutur3u.com',
        provisionInternalUser: false,
      });
      if (expected === null) expect(result).toBeNull();
      else expect(result).toMatchObject(expected);
    }
  );

  it.each(['disabled', 'quarantined', 'archived'])(
    'routes a %s address to catch-all without recreating its mailbox',
    async (status) => {
      const result = await resolveInboundMailbox({
        admin: adminWithRows({
          mail_domains: [
            {
              id: 'ingress',
              catch_all_enabled: true,
              catch_all_mailbox_id: 'fallback',
            },
          ],
          mail_mailboxes: [
            {
              id: 'reserved',
              address: 'former@example.com',
              domain_id: 'canonical',
              status,
            },
            { id: 'fallback', domain_id: 'canonical', status: 'active' },
          ],
        }),
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'former@example.com',
        ingressDomainId: 'ingress',
      });
      expect(result).toMatchObject({
        mailbox: { id: 'fallback' },
        route: 'catch_all',
      });
    }
  );
});

describe('verified self-delivery', () => {
  it('adds Inbox to an existing sent copy without duplicating the message', async () => {
    const sent = {
      id: 'sent',
      direction: 'outbound',
      internet_message_id: '<self@example.com>',
    };
    const assignments: unknown[] = [];
    const admin = {
      schema: () => ({
        from: (table: string) => {
          const filters: string[] = [];
          const query = {
            select: () => query,
            eq: (key: string) => {
              filters.push(key);
              return query;
            },
            upsert: (value: unknown) => {
              if (table === 'mail_message_labels') assignments.push(value);
              return query;
            },
            single: async () => ({ data: { id: 'inbox' }, error: null }),
            maybeSingle: async () => ({
              data: filters.includes('internet_message_id') ? sent : null,
              error: null,
            }),
          };
          return query;
        },
      }),
    };
    const message = await createInboundMessage({
      admin,
      mailbox: { id: 'personal' },
      provider: 'cloudflare',
      providerMessageId: 'incoming',
      rawMessageId: 'raw',
      parsed: {
        internetMessageId: '<self@example.com>',
        attachments: [],
        headers: {},
        references: [],
        inReplyTo: null,
        bodyHtml: null,
        bodyText: 'test',
        cc: [],
        to: [],
        from: null,
        subject: 'test',
      },
    });
    expect(message).toBe(sent);
    expect(assignments).toEqual([{ message_id: 'sent', label_id: 'inbox' }]);
  });
});
