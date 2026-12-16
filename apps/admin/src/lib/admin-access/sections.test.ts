import { describe, expect, it } from 'vitest';
import { decideGranteePage } from './page-decision';
import {
  ADMIN_ACCESS_SECTION_IDS,
  type AdminAccessGrant,
  type AdminAccessMode,
  type AdminAccessRole,
  type AdminAccessSectionId,
  adminAccessHomePath,
  adminAccessSectionForPage,
  findAdminAccessGrant,
  readableAdminAccessSections,
} from './sections';

const NOW = new Date('2026-12-16T10:00:00.000Z');

function grant(overrides: Partial<AdminAccessGrant> = {}): AdminAccessGrant {
  return {
    canWrite: false,
    email: 'person@example.com',
    expiresAt: null,
    id: 'grant-1',
    revokedAt: null,
    role: 'auditor',
    sections: ['deployments'],
    ...overrides,
  };
}

// Every role, section and mode: the expected outcome when the grant holds
// exactly that one section (with write access requested where the role can).
const MATRIX: [
  AdminAccessRole,
  boolean,
  AdminAccessSectionId,
  AdminAccessMode,
  boolean,
][] = [];
for (const [role, canWrite] of [
  ['auditor', false],
  ['staff', true],
  ['staff', false],
  ['custom', true],
  ['custom', false],
] as const) {
  for (const section of ADMIN_ACCESS_SECTION_IDS) {
    MATRIX.push([role, canWrite, section, 'read', true]);
    MATRIX.push([
      role,
      canWrite,
      section,
      'write',
      // Only staff/custom grants with write access, on the writable section.
      role !== 'auditor' && canWrite && section === 'changelog',
    ]);
  }
}

describe('admin access allow/deny matrix', () => {
  it.each(MATRIX)(
    '%s (canWrite=%s) on %s for %s -> %s',
    (role, canWrite, section, mode, allowed) => {
      const found = findAdminAccessGrant(
        [grant({ canWrite, role, sections: [section] })],
        section,
        mode,
        NOW
      );
      expect(found !== null).toBe(allowed);
    }
  );

  it('denies every section a grant does not list', () => {
    const grants = [
      grant({ role: 'staff', canWrite: true, sections: ['billing'] }),
    ];
    for (const section of ADMIN_ACCESS_SECTION_IDS) {
      if (section === 'billing') continue;
      expect(findAdminAccessGrant(grants, section, 'read', NOW)).toBeNull();
      expect(findAdminAccessGrant(grants, section, 'write', NOW)).toBeNull();
    }
  });

  it('never lets an auditor write, even with a corrupt canWrite flag', () => {
    const grants = [
      grant({ canWrite: true, role: 'auditor', sections: ['changelog'] }),
    ];
    expect(findAdminAccessGrant(grants, 'changelog', 'write', NOW)).toBeNull();
    expect(
      findAdminAccessGrant(grants, 'changelog', 'read', NOW)
    ).not.toBeNull();
  });

  it('denies no grants at all', () => {
    for (const section of ADMIN_ACCESS_SECTION_IDS) {
      expect(findAdminAccessGrant([], section, 'read', NOW)).toBeNull();
    }
  });
});

describe('expiry and revoke', () => {
  it('admits a grant until its expiry and denies it from then on', () => {
    const before = grant({ expiresAt: '2026-12-16T10:00:00.001Z' });
    const at = grant({ expiresAt: '2026-12-16T10:00:00.000Z' });
    expect(
      findAdminAccessGrant([before], 'deployments', 'read', NOW)
    ).not.toBeNull();
    expect(findAdminAccessGrant([at], 'deployments', 'read', NOW)).toBeNull();
  });

  it('denies a revoked grant', () => {
    expect(
      findAdminAccessGrant(
        [grant({ revokedAt: '2026-12-15T00:00:00.000Z' })],
        'deployments',
        'read',
        NOW
      )
    ).toBeNull();
  });

  it('denies an unparseable expiry', () => {
    expect(
      findAdminAccessGrant(
        [grant({ expiresAt: 'soon' })],
        'deployments',
        'read',
        NOW
      )
    ).toBeNull();
  });
});

describe('section pages', () => {
  it.each([
    ['/internal/deployments', 'deployments'],
    ['/internal/costs', 'billing'],
    ['/internal/access', 'audit_logs'],
    ['/internal/changelog', 'changelog'],
    ['/internal/changelog/new', 'changelog'],
    ['/internal/changelog/abc', 'changelog'],
    ['/internal//costs/', 'billing'],
  ])('%s belongs to %s', (path, section) => {
    expect(adminAccessSectionForPage(path)).toBe(section);
  });

  it.each([
    '/internal',
    '/internal/secrets',
    '/internal/deployments/extra',
    '/internal/costs-other',
    '/internal/monitoring/deployments',
    '/internal/changelogs',
    '/deployments',
    '/',
  ])('%s is not grantable', (path) => {
    expect(adminAccessSectionForPage(path)).toBeNull();
  });
});

describe('grantee pages', () => {
  const auditor = [
    grant({
      sections: ['billing', 'deployments'],
      expiresAt: '2027-01-15T00:00:00.000Z',
    }),
  ];

  it('lands on the first readable section', () => {
    expect(adminAccessHomePath('internal', auditor, NOW)).toBe(
      '/internal/deployments'
    );
    expect(readableAdminAccessSections(auditor, NOW)).toEqual([
      'deployments',
      'billing',
    ]);
  });

  it('allows granted pages on the root workspace', () => {
    expect(decideGranteePage('/internal/costs', auditor, NOW)).toEqual({
      kind: 'allow',
      section: 'billing',
    });
    expect(
      decideGranteePage(
        '/00000000-0000-0000-0000-000000000000/deployments',
        auditor,
        NOW
      )
    ).toEqual({ kind: 'allow', section: 'deployments' });
  });

  it.each([
    '/internal',
    '/internal/secrets',
    '/internal/changelog',
    '/internal/access',
    '/some-other-workspace/costs',
    '/',
  ])('redirects %s to the home section', (path) => {
    expect(decideGranteePage(path, auditor, NOW)).toMatchObject({
      kind: 'redirect',
      to: '/internal/deployments',
    });
  });

  it('opens the new-entry page only to changelog grants that can write', () => {
    const reader = [grant({ role: 'custom', sections: ['changelog'] })];
    const editor = [
      grant({ canWrite: true, role: 'staff', sections: ['changelog'] }),
    ];
    expect(
      decideGranteePage('/internal/changelog/new', reader, NOW)
    ).toMatchObject({ kind: 'redirect', to: '/internal/changelog' });
    expect(decideGranteePage('/internal/changelog/abc', reader, NOW)).toEqual({
      kind: 'allow',
      section: 'changelog',
    });
    expect(decideGranteePage('/internal/changelog/new', editor, NOW)).toEqual({
      kind: 'allow',
      section: 'changelog',
    });
  });

  it('has no decision once every grant expired', () => {
    expect(
      decideGranteePage(
        '/internal/costs',
        [grant({ expiresAt: '2026-12-01T00:00:00.000Z' })],
        NOW
      )
    ).toBeNull();
  });
});
