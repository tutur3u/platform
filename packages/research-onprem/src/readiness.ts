/**
 * Capabilities that must all exist before real documents may reach a model
 * endpoint on our GPU nodes or a client's machines:
 *
 * - `originAccess`: the node's cloudflared verifies the Cloudflare Access JWT
 *   at the origin, so a missing or misconfigured Access application cannot
 *   expose the model server.
 * - `erasure`: documents and derived data sent to an on-prem host can be
 *   erased on request.
 * - `ingestReadRace`: ingest reads each file through one O_NOFOLLOW handle
 *   whose fstat device and inode match the walk, with the real path and the
 *   size limit taken from that fstat.
 *
 * None exists, so each is the literal `false`. Turning one on is a code change
 * that ships the capability itself together with its tests, never a flag,
 * environment variable or config value.
 */
export const realDataCapabilities = [
  'originAccess',
  'erasure',
  'ingestReadRace',
] as const;
export type RealDataCapability = (typeof realDataCapabilities)[number];

export type RealDataReadiness = { readonly [K in RealDataCapability]: false };

export const realDataReadiness: RealDataReadiness = Object.freeze({
  originAccess: false,
  erasure: false,
  ingestReadRace: false,
});

const capabilityNames: Record<RealDataCapability, string> = {
  originAccess: 'origin Access (the node checking the Cloudflare Access JWT)',
  erasure: 'on-prem erasure',
  ingestReadRace:
    'race-free ingest reads (one O_NOFOLLOW handle matched to the walk by device and inode)',
};

/** The capabilities a readiness record lacks, in a fixed order. */
export function missingRealDataCapabilities(
  readiness: Readonly<Record<RealDataCapability, boolean>> = realDataReadiness
): RealDataCapability[] {
  return realDataCapabilities.filter((name) => readiness[name] !== true);
}

/** Whether real (non-synthetic) documents may reach an on-prem or GPU node model endpoint. */
export function realDataAllowed(
  readiness: Readonly<Record<RealDataCapability, boolean>> = realDataReadiness
): boolean {
  return missingRealDataCapabilities(readiness).length === 0;
}

/** The refusal names every required capability and marks the missing ones. */
export function realDataRefusal(
  readiness: Readonly<Record<RealDataCapability, boolean>> = realDataReadiness
): string {
  const missing = missingRealDataCapabilities(readiness);
  return `Real documents are not sent to on-prem or GPU node model endpoints until ${realDataCapabilities
    .map((name) => capabilityNames[name])
    .join(', ')} all exist. Missing: ${missing
    .map((name) => capabilityNames[name])
    .join(', ')}.`;
}
