/**
 * Sections of the Admin panel that can be granted to people who are not root
 * administrators. Everything else stays root-only: a page or endpoint is
 * reachable through a grant only when it is listed here and its server code
 * calls the section gate.
 *
 * A section is listed only after its pages and endpoints were checked to
 * return no secrets, tokens or credentials. The database constraint on
 * `private.admin_panel_access_grants.sections` mirrors these ids.
 */
export const ADMIN_ACCESS_SECTION_IDS = [
  'deployments',
  'billing',
  'audit_logs',
  'changelog',
] as const;

export type AdminAccessSectionId = (typeof ADMIN_ACCESS_SECTION_IDS)[number];

export type AdminAccessMode = 'read' | 'write';

export type AdminAccessRole = 'staff' | 'auditor' | 'custom';

export const ADMIN_ACCESS_ROLES: readonly AdminAccessRole[] = [
  'staff',
  'auditor',
  'custom',
];

interface AdminAccessSectionDefinition {
  /** Page paths below `/{wsId}`; a trailing `/*` also matches descendants. */
  pages: readonly string[];
  /** Whether a staff or custom grant with write access may change data here. */
  writable: boolean;
  /** Pages (as in `pages`) that only open for grants allowed to write. */
  writePages?: readonly string[];
}

export const ADMIN_ACCESS_SECTIONS: Record<
  AdminAccessSectionId,
  AdminAccessSectionDefinition
> = {
  deployments: { pages: ['/deployments'], writable: false },
  billing: { pages: ['/costs'], writable: false },
  audit_logs: { pages: ['/access'], writable: false },
  changelog: {
    pages: ['/changelog', '/changelog/*'],
    writable: true,
    writePages: ['/changelog/new'],
  },
};

export interface AdminAccessPreset {
  canWrite: boolean;
  expiresInDays: number | null;
  sections: readonly AdminAccessSectionId[];
}

export const ADMIN_ACCESS_PRESETS: Record<AdminAccessRole, AdminAccessPreset> =
  {
    staff: {
      canWrite: true,
      expiresInDays: null,
      sections: ['deployments', 'changelog'],
    },
    auditor: {
      canWrite: false,
      expiresInDays: 30,
      sections: ['deployments', 'audit_logs', 'billing'],
    },
    custom: { canWrite: false, expiresInDays: null, sections: [] },
  };

export const MAX_ADMIN_ACCESS_EXPIRY_DAYS = 365;

export interface AdminAccessGrant {
  canWrite: boolean;
  email: string;
  expiresAt: string | null;
  id: string;
  revokedAt: string | null;
  role: AdminAccessRole;
  sections: readonly string[];
}

export function isAdminAccessSectionId(
  value: unknown
): value is AdminAccessSectionId {
  return (
    typeof value === 'string' &&
    (ADMIN_ACCESS_SECTION_IDS as readonly string[]).includes(value)
  );
}

export function isAdminAccessGrantActive(
  grant: AdminAccessGrant,
  now: Date = new Date()
) {
  if (grant.revokedAt) return false;
  if (!grant.expiresAt) return true;
  const expiresAt = Date.parse(grant.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now.getTime();
}

/**
 * The grant that admits `mode` on `section`, or null. Auditors never write,
 * and writes need a section that allows them plus a grant that can write.
 */
export function findAdminAccessGrant(
  grants: readonly AdminAccessGrant[],
  section: AdminAccessSectionId,
  mode: AdminAccessMode,
  now: Date = new Date()
): AdminAccessGrant | null {
  for (const grant of grants) {
    if (!isAdminAccessGrantActive(grant, now)) continue;
    if (!grant.sections.includes(section)) continue;
    if (mode === 'read') return grant;
    if (
      grant.role !== 'auditor' &&
      grant.canWrite &&
      ADMIN_ACCESS_SECTIONS[section].writable
    )
      return grant;
  }
  return null;
}

function normalizePath(pathname: string) {
  const collapsed = pathname.replace(/\/{2,}/gu, '/');
  return collapsed.length > 1 ? collapsed.replace(/\/+$/u, '') : collapsed;
}

function matchesPage(pattern: string, rest: string) {
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2);
    return rest.startsWith(`${base}/`) && rest.length > base.length + 1;
  }
  return rest === pattern;
}

/**
 * The section owning a dashboard page path such as `/internal/costs`, or null
 * when the path is not grantable. The first segment is the workspace slug.
 */
export function adminAccessSectionForPage(
  pathname: string
): AdminAccessSectionId | null {
  const path = normalizePath(pathname);
  const secondSlash = path.indexOf('/', 1);
  if (secondSlash < 0) return null;
  const rest = path.slice(secondSlash);
  for (const section of ADMIN_ACCESS_SECTION_IDS) {
    if (
      ADMIN_ACCESS_SECTIONS[section].pages.some((pattern) =>
        matchesPage(pattern, rest)
      )
    )
      return section;
  }
  return null;
}

/** Whether a page path such as `/internal/changelog/new` needs write access. */
export function adminAccessPageNeedsWrite(
  pathname: string,
  section: AdminAccessSectionId
) {
  const path = normalizePath(pathname);
  const secondSlash = path.indexOf('/', 1);
  if (secondSlash < 0) return false;
  const rest = path.slice(secondSlash);
  return (ADMIN_ACCESS_SECTIONS[section].writePages ?? []).some((pattern) =>
    matchesPage(pattern, rest)
  );
}

/** The first page a grantee lands on: their first granted section. */
export function adminAccessHomePath(
  wsSlug: string,
  grants: readonly AdminAccessGrant[],
  now: Date = new Date()
): string | null {
  for (const section of ADMIN_ACCESS_SECTION_IDS) {
    if (findAdminAccessGrant(grants, section, 'read', now)) {
      return `/${wsSlug}${ADMIN_ACCESS_SECTIONS[section].pages[0]}`;
    }
  }
  return null;
}

/** Sections a set of grants can read, in catalog order. */
export function readableAdminAccessSections(
  grants: readonly AdminAccessGrant[],
  now: Date = new Date()
): AdminAccessSectionId[] {
  return ADMIN_ACCESS_SECTION_IDS.filter((section) =>
    findAdminAccessGrant(grants, section, 'read', now)
  );
}
