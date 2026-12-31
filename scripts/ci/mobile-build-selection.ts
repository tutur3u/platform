import type { WorkflowDecisionInput } from '../../tuturuuu.ts';

// The Android smoke job covers portable changes. iOS also runs on every
// change that can alter the generated native projects or installed packages.
export function getMobileBuildDecision({
  changedFiles,
  eventName,
  workflowName,
}: WorkflowDecisionInput) {
  if (workflowName !== 'mobile-build-ios.yaml' || eventName !== 'pull_request')
    return undefined;

  const files = changedFiles?.map((file) =>
    file.replace(/\\/g, '/').replace(/^\.\//, '')
  );
  if (!files?.length) return undefined;

  const matchedPaths = files.filter(
    (file) =>
      !/^apps\/mobile-react-native\/(?:(?:src|test)\/|[^/]+\.mdx?$)/.test(file)
  );
  return {
    matchedPaths,
    reason: matchedPaths.length
      ? 'iOS native or shared build inputs changed'
      : 'Android covers portable React Native PR changes',
    shouldRun: matchedPaths.length > 0,
  };
}

// What the comparison of the shared channel protocol reads or installs.
const REALTIME_PATHS =
  /^(?:(?:apps\/meet-realtime|packages\/realtime|patches|\.github\/actions\/setup-bun-with-retry)\/|(?:bun\.lock|package\.json|bunfig\.toml|\.npmrc|scripts\/ci\/(?:mobile-build-selection\.ts|(?:setup-bun|run)-with-backoff\.sh)|\.github\/workflows\/mobile\.yaml)$)/;

// An absent key keeps the job, so unknown changes still run the comparison.
export function getMobileAffectedJobs(
  changedFiles?: string[] | null
): Record<string, boolean> {
  if (!changedFiles?.length) return {};
  return {
    realtime: changedFiles.some((file) =>
      REALTIME_PATHS.test(file.replace(/\\/g, '/').replace(/^\.\//, ''))
    ),
  };
}
