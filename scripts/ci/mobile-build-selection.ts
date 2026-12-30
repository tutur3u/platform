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
