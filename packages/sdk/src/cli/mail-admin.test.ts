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
});
