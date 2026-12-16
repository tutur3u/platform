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
    options?: {
      confirmedUsers?: Record<
        string,
        { display_name: string; user_id: string }
      >;
      employeeRpc?: (
        name: string,
        args: Record<string, unknown>
      ) => Promise<{ data: unknown; error: unknown }>;
      readableCounts?: Record<string, number>;
      totalCounts?: Record<string, number>;
    }
  ) {
    const employeeRpc =
      options?.employeeRpc ??
      vi.fn(async () => ({ data: { managed: false }, error: null }));
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === 'employee_inbound_mailbox') {
        return employeeRpc(name, args);
      }
      if (name === 'mail_mailbox_readable_counts') {
        const ids = (args.p_mailbox_ids as string[]) ?? [];
        return {
          data: ids.map((id) => {
            const readable = options?.readableCounts?.[id] ?? 1;
            const total = options?.totalCounts?.[id] ?? readable;
            return {
              mailbox_id: id,
              readable_manager_count: readable,
              readable_member_count: readable,
              readable_owner_count: readable,
              total_member_count: total,
            };
          }),
          error: null,
        };
      }
      if (name === 'find_confirmed_readable_user_by_email') {
        const email = String(args.p_email ?? '').toLowerCase();
        const match = options?.confirmedUsers?.[email];
        return {
          data: match ? [{ ...match, email }] : [],
          error: null,
        };
      }
      return { data: null, error: null };
    });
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
    return {
      admin: { from, schema: () => ({ from, rpc }) },
      employeeRpc,
      rpc,
    };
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
      {
        address: 'phucvo@tuturuuu.com',
        domain_id: 'canonical',
        id: 'fallback',
        status: 'active',
        type: 'personal',
      },
    ],
  };

  it.each([
    ['offboarded', true],
    ['offboarded', false],
    ['preflight', true],
    ['preflight', false],
  ] as const)(
    'routes a %s managed staff address to catch-all with a former label (provision=%s)',
    async (reason, provisionInternalUser) => {
      const employeeRpc = vi.fn().mockResolvedValue({
        data: { managed: true, mailbox: null, reason },
        error: null,
      });
      const { admin } = adminWithRows(staffIngress, { employeeRpc });
      await expect(
        resolveInboundMailbox({
          admin,
          canonicalDomainId: 'canonical',
          canonicalRecipient: 'Staff-Fixture@TUTURUUU.COM',
          ingressDomainId: 'ingress',
          provisionInternalUser,
        })
      ).resolves.toEqual({
        catchAllLabel: {
          name: 'former: staff-fixture',
          slug: 'former-staff-fixture',
        },
        mailbox: staffIngress.mail_mailboxes[0],
        route: 'catch_all',
      });
      expect(employeeRpc).toHaveBeenCalledExactlyOnceWith(
        'employee_inbound_mailbox',
        {
          p_email: 'staff-fixture@tuturuuu.com',
          p_domain_id: 'canonical',
        }
      );
    }
  );

  it.each(['provisioning', 'suspended', 'integrity'] as const)(
    'fails closed on %s managed staff state instead of leaking mail to catch-all',
    async (reason) => {
      const employeeRpc = vi.fn().mockResolvedValue({
        data: { managed: true, mailbox: null, reason },
        error: null,
      });
      const { admin } = adminWithRows(staffIngress, { employeeRpc });
      await expect(
        resolveInboundMailbox({
          admin,
          canonicalDomainId: 'canonical',
          canonicalRecipient: 'active-staff@tuturuuu.com',
          ingressDomainId: 'ingress',
          provisionInternalUser: false,
        })
      ).resolves.toBeNull();
    }
  );

  it('routes an eligible managed staff address to its verified mailbox', async () => {
    const employeeRpc = vi.fn().mockResolvedValue({
      data: {
        managed: true,
        mailbox: {
          address: 'staff-fixture@tuturuuu.com',
          id: 'staff-mailbox',
          status: 'active',
          type: 'personal',
        },
      },
      error: null,
    });
    const { admin } = adminWithRows(staffIngress, { employeeRpc });
    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'staff-fixture@tuturuuu.com',
        ingressDomainId: 'ingress',
        provisionInternalUser: false,
      })
    ).resolves.toEqual({
      mailbox: {
        address: 'staff-fixture@tuturuuu.com',
        id: 'staff-mailbox',
        status: 'active',
        type: 'personal',
      },
      route: 'exact',
    });
  });

  it('leaves catch-all enabled for an unmanaged address on the staff domain', async () => {
    const { admin } = adminWithRows(staffIngress);
    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'unassigned-fixture@tuturuuu.com',
        ingressDomainId: 'ingress',
        provisionInternalUser: false,
      })
    ).resolves.toEqual({
      catchAllLabel: null,
      mailbox: staffIngress.mail_mailboxes[0],
      route: 'catch_all',
    });
  });

  it('falls back to catch-all when an orphaned personal mailbox has 0 members', async () => {
    const { admin } = adminWithRows(
      {
        ...staffIngress,
        mail_mailboxes: [
          {
            address: 'orphaned@tuturuuu.com',
            domain_id: 'canonical',
            id: 'orphaned-personal',
            status: 'active',
            type: 'personal',
          },
          ...staffIngress.mail_mailboxes,
        ],
      },
      {
        readableCounts: {
          fallback: 1,
          'orphaned-personal': 0,
        },
        totalCounts: {
          fallback: 1,
          'orphaned-personal': 0,
        },
      }
    );

    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'orphaned@tuturuuu.com',
        ingressDomainId: 'ingress',
      })
    ).resolves.toEqual({
      catchAllLabel: null,
      mailbox: staffIngress.mail_mailboxes[0],
      route: 'catch_all',
    });
  });

  it('fails closed when an active personal mailbox has an assigned but temporarily unreadable owner', async () => {
    const { admin } = adminWithRows(
      {
        ...staffIngress,
        mail_mailboxes: [
          {
            address: 'suspended-staff@tuturuuu.com',
            domain_id: 'canonical',
            id: 'suspended-personal',
            status: 'active',
            type: 'personal',
          },
          ...staffIngress.mail_mailboxes,
        ],
      },
      {
        readableCounts: {
          fallback: 1,
          'suspended-personal': 0,
        },
        totalCounts: {
          fallback: 1,
          'suspended-personal': 1,
        },
      }
    );

    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'suspended-staff@tuturuuu.com',
        ingressDomainId: 'ingress',
      })
    ).resolves.toBeNull();
  });

  it('refuses delivering to a catch-all mailbox with 0 readable members', async () => {
    const { admin } = adminWithRows(staffIngress, {
      readableCounts: {
        fallback: 0,
      },
    });

    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'unassigned@tuturuuu.com',
        ingressDomainId: 'ingress',
        provisionInternalUser: false,
      })
    ).resolves.toBeNull();
  });

  it('delivers to an active shared mailbox with >= 1 readable member', async () => {
    const shared = {
      address: 'marketing@tuturuuu.com',
      domain_id: 'canonical',
      id: 'shared-marketing',
      status: 'active',
      type: 'shared',
    };
    const { admin } = adminWithRows({
      ...staffIngress,
      mail_mailboxes: [shared, ...staffIngress.mail_mailboxes],
    });

    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'marketing@tuturuuu.com',
        ingressDomainId: 'ingress',
        provisionInternalUser: false,
      })
    ).resolves.toEqual({
      mailbox: shared,
      route: 'exact',
    });
  });

  it('does not deliver to an exact mailbox if managed identity lookup fails', async () => {
    const employeeRpc = vi
      .fn()
      .mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const { admin } = adminWithRows(
      {
        ...staffIngress,
        mail_mailboxes: [
          {
            address: 'staff-fixture@tuturuuu.com',
            domain_id: 'canonical',
            id: 'exact',
            status: 'active',
            type: 'personal',
          },
        ],
      },
      { employeeRpc }
    );
    await expect(
      resolveInboundMailbox({
        admin,
        canonicalDomainId: 'canonical',
        canonicalRecipient: 'staff-fixture@tuturuuu.com',
        ingressDomainId: 'ingress',
      })
    ).rejects.toThrow('Failed to resolve managed inbound mailbox');
  });

  it('gives an active exact mailbox precedence over catch-all', async () => {
    const { admin } = adminWithRows({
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
          type: 'personal',
        },
        {
          domain_id: 'staff',
          id: 'fallback',
          status: 'active',
          type: 'personal',
        },
      ],
    });
    const result = await resolveInboundMailbox({
      admin,
      canonicalDomainId: 'canonical',
      canonicalRecipient: 'known@example.com',
      ingressDomainId: 'ingress',
      provisionInternalUser: false,
    });

    expect(result).toMatchObject({ mailbox: { id: 'exact' }, route: 'exact' });
  });

  it('uses only an enabled active canonical catch-all target', async () => {
    const { admin } = adminWithRows({
      mail_domains: [
        {
          catch_all_enabled: true,
          catch_all_mailbox_id: 'fallback',
          id: 'ingress',
        },
      ],
      mail_mailboxes: [
        {
          domain_id: 'canonical',
          id: 'fallback',
          status: 'active',
          type: 'personal',
        },
      ],
    });
    const result = await resolveInboundMailbox({
      admin,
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
      const { admin } = adminWithRows({
        mail_domains: [
          {
            id: 'reviewer',
            catch_all_domain_id: 'staff',
            catch_all_enabled: true,
            catch_all_mailbox_id: 'fallback',
          },
        ],
        mail_mailboxes: [
          {
            domain_id: domain,
            id: 'fallback',
            status: 'active',
            type: 'personal',
          },
        ],
      });
      const result = await resolveInboundMailbox({
        admin,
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
      const { admin } = adminWithRows({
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
            type: 'personal',
          },
          {
            id: 'fallback',
            domain_id: 'canonical',
            status: 'active',
            type: 'personal',
          },
        ],
      });
      const result = await resolveInboundMailbox({
        admin,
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
