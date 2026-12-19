/** The Office suite apps, which list one another in their sidebars. */
export const OFFICE_SUITE_APP_SLUGS = [
  'documents',
  'slides',
  'sheets',
  'forms',
] as const;

export type OfficeSuiteAppSlug = (typeof OFFICE_SUITE_APP_SLUGS)[number];

export function isOfficeSuiteApp(slug: string): slug is OfficeSuiteAppSlug {
  return (OFFICE_SUITE_APP_SLUGS as readonly string[]).includes(slug);
}
