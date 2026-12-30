import { appendFileSync } from 'node:fs';

export function testFlightReady(build, betaDetail) {
  return (
    build?.attributes?.processingState === 'VALID' &&
    build.attributes.expired !== true &&
    betaDetail?.attributes?.internalBuildState === 'IN_BETA_TESTING'
  );
}

// Logs name the group kind only; group ids and names stay out of CI output.
export function betaGroupKind(group) {
  if (group.attributes?.isInternalGroup === true) return 'Internal';
  if (group.attributes?.isInternalGroup === false) return 'External';
  return 'Unclassified';
}

function assertInternalTestFlightGroup(groups, groupId) {
  const internal = groups.filter(
    (group) => group.attributes?.isInternalGroup === true
  );
  if (!internal.some((group) => group.id === groupId)) {
    throw new Error('The configured TestFlight group must be internal');
  }
  if (
    internal.some(
      (group) =>
        group.id !== groupId && group.attributes?.hasAccessToAllBuilds !== false
    )
  ) {
    throw new Error(
      'Another internal TestFlight group could receive the build automatically'
    );
  }
}

const GROUP_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function verifyInternalTestFlightGroup(
  apple,
  appId,
  listAppleResources,
  { groupId, groupName } = {}
) {
  const groups = await listAppleResources(
    apple,
    `/v1/apps/${appId}/betaGroups?limit=200`
  );
  if (!groupId) {
    if (!groupName?.trim())
      throw new Error('An exact TestFlight group name is required');
    const matches = groups.filter(
      (group) => group.attributes?.name === groupName
    );
    if (matches.length !== 1)
      throw new Error('Expected one exact TestFlight group match');
    groupId = matches[0].id;
  }
  if (!GROUP_ID.test(groupId))
    throw new Error('An explicit internal TestFlight group ID is required');
  assertInternalTestFlightGroup(groups, groupId);
  // Apple only permits App Store Connect team members in internal groups.
  const testers = await listAppleResources(
    apple,
    `/v1/betaGroups/${groupId}/betaTesters?limit=2`
  );
  if (testers.length !== 1)
    throw new Error(
      'Expected exactly one tester in the dedicated TestFlight group'
    );
  return groupId;
}

export function internalTestFlightCanAssign(build, detail) {
  return (
    build?.attributes?.processingState === 'VALID' &&
    build.attributes.expired !== true &&
    detail?.attributes?.internalBuildState === 'READY_FOR_BETA_TESTING'
  );
}

export function internalTestFlightConfig(build, config) {
  if (build.attributes?.buildAudienceType !== 'INTERNAL_ONLY') {
    throw new Error('Apple did not mark the build as TestFlight Internal Only');
  }
  const groupId = process.env.TESTFLIGHT_INTERNAL_GROUP_ID;
  if (!GROUP_ID.test(groupId ?? '')) {
    throw new Error('A pinned internal TestFlight group ID is required');
  }
  config.groups = groupId;
  config.enabled = 'true';
  config.externalGroups = '';
}

export async function runInternalTestFlightGroupCheck(
  connectApple,
  listAppleResources
) {
  const { apple, appId } = await connectApple();
  const id = await verifyInternalTestFlightGroup(
    apple,
    appId,
    listAppleResources,
    {
      groupId: process.env.TESTFLIGHT_INTERNAL_GROUP_ID,
      groupName: process.env.TESTFLIGHT_INTERNAL_GROUP_NAME,
    }
  );
  appendFileSync(process.env.GITHUB_OUTPUT, `id=${id}\n`);
}

export function selectBetaGroups(
  groups,
  enabled,
  configuredGroups = '',
  externalGroups = ''
) {
  if (enabled === 'false') return [];
  if (enabled !== 'true')
    throw new Error('TESTFLIGHT_BETA_ENABLED must be true or false');
  const externalNames = externalGroups
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  if (externalNames.some((name) => name.toLowerCase() === 'all')) {
    throw new Error(
      'TESTFLIGHT_EXTERNAL_BETA_GROUPS must name exact groups; all is forbidden'
    );
  }
  const internal = groups.filter(
    (group) => group.attributes?.isInternalGroup === true
  );
  const external = groups.filter(
    (group) => group.attributes?.isInternalGroup === false
  );
  const names = configuredGroups.trim();
  if (names && names !== 'all') {
    // Errors name the variable entry, never the configured group value.
    for (const [index, name] of names
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .entries()) {
      if (
        !groups.some((group) =>
          [group.id, group.attributes?.name].includes(name)
        )
      )
        throw new Error(
          `Unknown TestFlight beta group (TESTFLIGHT_BETA_GROUPS entry ${index + 1})`
        );
    }
  }
  const internalSelection =
    !names || names === 'all'
      ? internal
      : internal.filter((group) =>
          names
            .split(',')
            .some((name) =>
              [group.id, group.attributes?.name].includes(name.trim())
            )
        );
  for (const [index, name] of externalNames.entries()) {
    if (
      !external.some((group) =>
        [group.id, group.attributes?.name].includes(name)
      )
    ) {
      throw new Error(
        `Unknown external TestFlight beta group (TESTFLIGHT_EXTERNAL_BETA_GROUPS entry ${index + 1})`
      );
    }
  }
  return [
    ...internalSelection,
    ...external.filter((group) =>
      externalNames.some((name) =>
        [group.id, group.attributes?.name].includes(name)
      )
    ),
  ];
}
