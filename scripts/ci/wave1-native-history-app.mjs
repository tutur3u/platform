import { PublicationHistoryBudgetError } from './wave1-native-history-outcomes.mjs';
import { profiles } from './wave1-native-profile.mjs';

export const dispatchWorkflow = 'wave1-native-production.yaml';
const dispatchPath = '.github/workflows/' + dispatchWorkflow;
const dispatchTitle = 'Wave-1 production publication (';
const titlePattern = /^Wave-1 production publication \(([a-z0-9-]+)\)$/u;
const qualificationArtifact =
  /^wave1-([a-z0-9-]+)-production-(?:release-)?([a-f0-9]{40})$/u;
const publicationArtifact =
  /^wave1-([a-z0-9-]+)-production-(?:publication|preflight-failure)-([a-f0-9]{40})-(\d{1,16})-([1-9]\d{0,2})$/u;
const artifactPageSize = 10;

function knownApp(value) {
  return value && Object.hasOwn(profiles.apps, value) ? value : null;
}

export function dispatchOwner(source, run) {
  if (
    source !== dispatchWorkflow ||
    run.path !== dispatchPath ||
    run.event !== 'workflow_dispatch'
  )
    return null;
  const title = typeof run.display_title === 'string' ? run.display_title : '';
  return knownApp(titlePattern.exec(title)?.[1]);
}

/**
 * Direct dispatches have one immutable app input. The dispatch title binds it
 * without another read. An older dispatch can prove the same input with its
 * same-SHA qualification artifact. Planner runs may carry several apps, and
 * missing, partial or contradictory direct evidence keeps jobs in scope.
 */
export async function canPublishApp({ app, source, run, base, read }) {
  if (
    source !== dispatchWorkflow ||
    run.path !== dispatchPath ||
    run.event !== 'workflow_dispatch'
  )
    return true;

  const title = typeof run.display_title === 'string' ? run.display_title : '';
  const titleApp = dispatchOwner(source, run);
  if (titleApp) return titleApp === app;

  if (
    run.status !== 'completed' ||
    title.startsWith(dispatchTitle) ||
    !/^[a-f0-9]{40}$/u.test(run.head_sha ?? '')
  )
    return true;

  let inventory;
  try {
    inventory = await read(
      base + '/runs/' + run.id + '/artifacts?per_page=' + artifactPageSize
    );
  } catch (error) {
    if (error instanceof PublicationHistoryBudgetError) throw error;
    return true;
  }
  if (
    !Array.isArray(inventory?.artifacts) ||
    inventory.total_count !== inventory.artifacts.length ||
    inventory.artifacts.length >= artifactPageSize
  )
    return true;

  const identifiedApps = new Set();
  for (const artifact of inventory.artifacts) {
    if (typeof artifact?.name !== 'string') return true;
    const match =
      qualificationArtifact.exec(artifact.name) ??
      publicationArtifact.exec(artifact.name);
    if (
      match?.[2] === run.head_sha &&
      (!match[3] || match[3] === String(run.id)) &&
      knownApp(match[1])
    )
      identifiedApps.add(match[1]);
  }
  return identifiedApps.size !== 1 || identifiedApps.has(app);
}
