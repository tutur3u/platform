import { deploymentJobs } from '../desktop-canary/deployment-history.mjs';

const workflow = '.github/workflows/desktop-nightly-release.yaml';
const publish =
  'Revalidate the offer and replace only the private feed snapshot';
const canary = '^Private Canary from ';
const stable = '^Release Tuturuuu from ';

/** Find results independently of the age or volume of Linux admission ticks. */
export async function desktopResults(get, patterns) {
  const read = (path) => get('/' + path);
  const results = new Map();
  const signed = new Set();
  for (const environment of ['desktop-beta', 'desktop-owner-approval']) {
    const approval = environment === 'desktop-owner-approval';
    for await (const job of deploymentJobs(read, environment, { size: 8 })) {
      if (job.conclusion !== 'success') continue;
      const pattern =
        job.name === 'Sign and notarize the Mac app' ? stable : canary;
      if (!patterns.has(pattern) || (!approval && signed.has(pattern)))
        continue;
      if (
        approval
          ? job.name !== 'canary-approval' ||
            job.run_attempt !== 1 ||
            !job.steps?.some(
              ({ name, conclusion }) =>
                name === publish && conclusion === 'success'
            )
          : !['canary-sign', 'Sign and notarize the Mac app'].includes(job.name)
      )
        continue;
      const run = await read('actions/runs/' + job.run_id);
      if (
        run.path !== workflow ||
        run.head_branch !== 'main' ||
        run.id !== job.run_id ||
        run.head_sha !== job.head_sha ||
        !new RegExp(pattern, 'u').test(run.display_title ?? '')
      )
        continue;
      const created = new Date(run.created_at).toISOString();
      const at = new Date(job.completed_at ?? job.started_at).toISOString();
      const step = approval ? publish : `job:${job.name}`;
      const entry = results.get(run.id) ?? {
        id: run.id,
        at,
        created,
        outcome: 'succeeded',
        scheduled: run.event === 'schedule',
        matches: [pattern],
        steps: [],
        holdUntil: null,
      };
      entry.steps.push(step);
      results.set(run.id, entry);
      if (approval) break;
      signed.add(pattern);
      if (
        [...patterns.keys()]
          .filter((pattern) => [canary, stable].includes(pattern))
          .every((pattern) => signed.has(pattern))
      )
        break;
    }
  }
  return [...results.values()];
}
