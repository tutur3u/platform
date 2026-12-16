import { describe, expect, it } from 'vitest';
import { parseAdminAccessGrantInput } from './grant-input';

const NOW = new Date('2026-12-16T10:00:00.000Z');

describe('parseAdminAccessGrantInput', () => {
  it('defaults an auditor to read-only access ending in 30 days', () => {
    expect(
      parseAdminAccessGrantInput(
        {
          email: ' Auditor@Example.COM ',
          role: 'auditor',
          sections: ['deployments', 'billing', 'deployments'],
        },
        NOW
      )
    ).toEqual({
      ok: true,
      value: {
        canWrite: false,
        email: 'auditor@example.com',
        expiresAt: '2027-01-15T10:00:00.000Z',
        note: null,
        role: 'auditor',
        sections: ['billing', 'deployments'],
        sendInvite: false,
      },
    });
  });

  it('keeps an explicit no-expiry choice for an auditor', () => {
    const result = parseAdminAccessGrantInput(
      {
        email: 'a@example.com',
        expiresAt: null,
        role: 'auditor',
        sections: ['billing'],
      },
      NOW
    );
    expect(result.ok && result.value.expiresAt).toBeNull();
  });

  it('refuses an auditor with write access instead of downgrading it', () => {
    expect(
      parseAdminAccessGrantInput(
        {
          canWrite: true,
          email: 'a@example.com',
          role: 'auditor',
          sections: ['changelog'],
        },
        NOW
      )
    ).toEqual({ error: 'auditor_write', ok: false });
  });

  it('defaults staff to write access with no end date', () => {
    const result = parseAdminAccessGrantInput(
      { email: 's@example.com', role: 'staff', sections: ['changelog'] },
      NOW
    );
    expect(result).toMatchObject({
      ok: true,
      value: { canWrite: true, expiresAt: null },
    });
  });

  it.each([
    [{ email: 'not-an-email', role: 'staff', sections: ['billing'] }],
    [{ email: 'a@example.com', role: 'owner', sections: ['billing'] }],
    [{ email: 'a@example.com', role: 'staff', sections: [] }],
    [{ email: 'a@example.com', role: 'staff', sections: ['secrets'] }],
    [
      {
        email: 'a@example.com',
        role: 'staff',
        sections: ['billing'],
        expiresAt: 'tomorrow',
      },
    ],
    [null],
  ])('refuses invalid input %#', (body) => {
    expect(parseAdminAccessGrantInput(body, NOW)).toEqual({
      error: 'invalid',
      ok: false,
    });
  });

  it('refuses an expiry in the past or beyond a year', () => {
    const base = {
      email: 'a@example.com',
      role: 'staff',
      sections: ['billing'],
    };
    expect(
      parseAdminAccessGrantInput(
        { ...base, expiresAt: '2026-12-16T09:59:59.000Z' },
        NOW
      )
    ).toEqual({ error: 'expiry_past', ok: false });
    expect(
      parseAdminAccessGrantInput(
        { ...base, expiresAt: '2027-12-17T10:00:00.000Z' },
        NOW
      )
    ).toEqual({ error: 'expiry_too_far', ok: false });
  });
});
