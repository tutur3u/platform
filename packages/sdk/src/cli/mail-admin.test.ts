import { describe, expect, it, vi } from 'vitest';
import { parseArgs } from './args';
import { runMailAdmin } from './mail-admin';

const memberId = '9189a710-1ecd-4ff6-8746-0c85dfb60296';
const mailboxId = '9a125158-53a2-477d-867f-37a6a404615a';
const address = 'mail-admin-fixture@tuturuuu.com';

describe('mail admin CLI', () => {
  it.each([false, true])(
    'sends explicit apply=%s to the staff route',
    async (apply) => {
      const args = parseArgs([
        'admin',
        'grant',
        address.toUpperCase(),
        '--member',
        memberId,
        ...(apply ? ['--apply'] : []),
      ]);
      const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
        Response.json({
          address,
          mailboxId,
          memberId,
          dryRun: !apply,
          role: 'viewer',
          outcome: apply ? 'granted' : 'would_grant',
          unexpectedContent: 'synthetic marker',
        })
      );
      const write = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation(() => true);
      try {
        await runMailAdmin(args.positionals, args.flags, () => ({
          baseUrl: 'https://platform.example.invalid',
          fetch,
        }));
        expect(fetch).toHaveBeenCalledOnce();
        const call = fetch.mock.calls[0];
        expect(String(call?.[0])).toBe(
          'https://platform.example.invalid/api/v1/admin/mail'
        );
        expect(call?.[1]).toMatchObject({
          method: 'POST',
          cache: 'no-store',
          body: JSON.stringify({
            operation: 'grant',
            address,
            member: memberId,
            apply,
            ensureOwner: false,
          }),
        });
        expect(write.mock.calls[0]?.[0]).not.toContain('synthetic marker');
      } finally {
        write.mockRestore();
      }
    }
  );

  it('accepts underscores in the local part exactly as the mailbox schema does', async () => {
    const underscored = 'mail_admin_fixture@tuturuuu.com';
    const args = parseArgs(['admin', 'inspect', underscored.toUpperCase()]);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        address: underscored,
        domainStatus: 'active',
        employeeRoute: 'unmanaged',
        deliveryModes: [],
        mailbox: null,
        recentRouting: [],
      })
    );
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await runMailAdmin(args.positionals, args.flags, () => ({
        baseUrl: 'https://platform.example.invalid',
        fetch,
      }));
      expect(fetch.mock.calls[0]?.[1]?.body).toBe(
        JSON.stringify({ operation: 'inspect', address: underscored })
      );
    } finally {
      write.mockRestore();
    }
  });

  it('keeps ensure-owner in preview without a bare apply flag', async () => {
    const args = parseArgs([
      'admin',
      'grant',
      address,
      '--member',
      memberId,
      '--ensure-owner',
    ]);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        address,
        mailboxId: null,
        memberId,
        dryRun: true,
        role: 'owner',
        outcome: 'would_provision',
      })
    );
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await runMailAdmin(args.positionals, args.flags, () => ({
        baseUrl: 'https://platform.example.invalid',
        fetch,
      }));
      expect(fetch.mock.calls[0]?.[1]?.body).toContain('"ensureOwner":true');
      expect(fetch.mock.calls[0]?.[1]?.body).toContain('"apply":false');
    } finally {
      write.mockRestore();
    }
  });

  it.each([
    ['admin', 'inspect', 'qa@sub.tuturuuu.com'],
    ['admin', 'inspect', 'qa@tuturuuu.com.example.invalid'],
    ['admin', 'inspect', 'display <qa@tuturuuu.com>'],
    ['admin', 'inspect', address, '--apply'],
    ['admin', 'grant', address, '--member', 'display-name'],
    ['admin', 'grant', address, '--member', memberId, '--apply=false'],
    ['admin', 'grant', address, '--member', memberId, '--apply', '--dry-run'],
  ])(
    'refuses invalid arguments before obtaining client transport (%s %s)',
    async (...argv) => {
      const args = parseArgs(argv);
      const getOptions = vi.fn();
      await expect(
        runMailAdmin(args.positionals, args.flags, getOptions)
      ).rejects.toThrow();
      expect(getOptions).not.toHaveBeenCalled();
    }
  );

  const report = {
    operationId: '7a125158-53a2-477d-867f-37a6a404615a',
    dryRun: true,
    targetMailboxId: mailboxId,
    matched: 1,
    alreadyRecorded: 0,
    scanned: 1,
    actionable: 1,
    wouldRedeliver: 1,
    alreadyPresent: 0,
    skipped: {},
    shapes: {
      providers: { cloudflare: 1 },
      sourceMailboxes: 1,
      withAttachments: 0,
      firstReceivedOn: '2026-12-01',
      lastReceivedOn: '2026-12-01',
    },
    applied: null,
  };

  async function redeliver(
    flags: string[],
    body: unknown = report,
    platform = 'https://tuturuuu.com'
  ) {
    const args = parseArgs(['admin', 'redeliver', address, ...flags]);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(Response.json(body));
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await runMailAdmin(args.positionals, args.flags, (baseUrl) => ({
        baseUrl: baseUrl ?? platform,
        fetch,
      }));
      return { fetch, output: String(write.mock.calls[0]?.[0]) };
    } finally {
      write.mockRestore();
    }
  }

  it('previews redelivery against the Mail origin by default', async () => {
    const { fetch, output } = await redeliver([]);

    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      'https://mail.tuturuuu.com/api/v1/mail/admin/redeliver'
    );
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify({ address, apply: false, limit: 50 }),
    });
    expect(JSON.parse(output)).toEqual(report);
  });

  it('sends the dry-run count with apply', async () => {
    const { fetch } = await redeliver(['--apply', '--expect', '1']);

    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      body: JSON.stringify({ address, apply: true, expected: 1, limit: 50 }),
    });
  });

  it.each([
    ['apply without a count', ['--apply'], undefined],
    [
      'apply with dry-run',
      ['--apply', '--expect', '1', '--dry-run'],
      undefined,
    ],
    ['an unknown platform origin', [], 'https://platform.example.invalid'],
  ])('sends nothing for %s', async (_label, flags, platform) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const args = parseArgs(['admin', 'redeliver', address, ...flags]);

    await expect(
      runMailAdmin(args.positionals, args.flags, (baseUrl) => ({
        baseUrl: baseUrl ?? platform ?? 'https://tuturuuu.com',
        fetch,
      }))
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a report that carries message content', async () => {
    await expect(
      redeliver([], { ...report, subject: 'synthetic marker' })
    ).rejects.toThrow();
  });
});
