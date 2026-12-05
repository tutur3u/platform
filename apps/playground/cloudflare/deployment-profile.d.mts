export const STAFF_GUARD_SERVICE: Readonly<{
  binding: 'ABUSE_GUARD';
  service: 'tuturuuu-abuse-guard';
  entrypoint: 'AbuseGuardEntrypoint';
}>;

export function deploymentProfile(
  value?: string,
  commit?: string
): {
  name: string;
  vars: { PLATFORM_BUILD_COMMIT_HASH: string };
};
