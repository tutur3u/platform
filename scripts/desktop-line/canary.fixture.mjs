// The answers of GitHub for runs of Canary, the newest first. Tests use them.
import { OFFER, WITHDRAWAL } from './canary.mjs';

const HEAD = 'c'.repeat(40);

export function canaryOnGitHub(runs) {
  const jobsOf = ({ id, offered, withdrawn, source, steps = [] }) => {
    const job = (number, name, all) => ({
      id: id * 10 + number,
      run_id: id,
      head_sha: HEAD,
      name,
      conclusion: 'success',
      steps: all.map(([title, conclusion, at]) => ({
        name: title,
        conclusion,
        completed_at: at,
      })),
    });
    const word = (isDone) => (isDone ? 'success' : 'failure');
    return [
      source &&
        job(1, 'canary-sign', [
          [`Record Canary source ${source}`, 'success'],
          ...steps.map((name) => [name, 'success']),
        ]),
      offered &&
        job(2, OFFER.job, [[OFFER.step, word(offered.done), offered.at]]),
      withdrawn &&
        job(3, WITHDRAWAL.job, [
          [WITHDRAWAL.step, word(withdrawn.done), withdrawn.at],
        ]),
    ].filter(Boolean);
  };
  const all = runs.flatMap(jobsOf);
  return (path) => {
    const environment = /environment=([a-z-]+)/u.exec(path)?.[1];
    if (environment) {
      const { job: name } = [OFFER, WITHDRAWAL].find(
        (kind) => kind.environment === environment
      );
      return all
        .filter((job) => job.name === name)
        .map((job) => ({ id: job.id, sha: HEAD, ref: 'main', environment }));
    }
    const [, kind, id, rest] =
      /^(deployments|actions\/(?:runs|jobs))\/(\d+)(.*)$/u.exec(path);
    if (kind === 'deployments')
      return [
        {
          log_url: `https://github.com/tutur3u/platform/actions/runs/${Math.floor(id / 10)}/job/${id}`,
        },
      ];
    if (kind === 'actions/jobs')
      return all.find((job) => String(job.id) === id);
    if (!rest)
      return {
        path: '.github/workflows/desktop-nightly-release.yaml',
        head_branch: 'main',
      };
    const jobs = all.filter((job) => String(job.run_id) === id);
    return { jobs, total_count: jobs.length };
  };
}
