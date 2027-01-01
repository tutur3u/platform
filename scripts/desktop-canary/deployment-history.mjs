// Environment deployments index jobs that reached a protected environment.
// A deployment locates the job. Its status alone does not prove a release.
export async function* deploymentJobs(
  read,
  environment,
  { pages = 2, size = 5 } = {}
) {
  const seen = new Set();
  for (let page = 1; page <= pages; page++) {
    const entries = await read(
      `deployments?environment=${environment}&ref=main&per_page=${size}&page=${page}`
    );
    if (!Array.isArray(entries) || entries.length > size)
      throw new Error('Incomplete Desktop deployment history');
    for (const entry of entries) {
      if (
        entry.ref !== 'main' ||
        entry.environment !== environment ||
        !Number.isSafeInteger(entry.id) ||
        entry.id < 1 ||
        seen.has(entry.id)
      )
        throw new Error('Invalid Desktop deployment history');
      seen.add(entry.id);
      const statuses = await read(
        `deployments/${entry.id}/statuses?per_page=1`
      );
      if (!Array.isArray(statuses) || statuses.length > 1)
        throw new Error('Incomplete Desktop deployment statuses');
      const match =
        /^https:\/\/github\.com\/tutur3u\/platform\/actions\/runs\/(\d+)\/job\/(\d+)$/u.exec(
          statuses[0]?.log_url ?? ''
        );
      if (!match) {
        if (environment === 'desktop-owner-approval')
          throw new Error('Reconcile Desktop approval without a job');
        continue;
      }
      const [, runId, jobId] = match;
      const job = await read(`actions/jobs/${jobId}`);
      if (
        String(job.id) !== jobId ||
        String(job.run_id) !== runId ||
        job.head_sha !== entry.sha
      )
        throw new Error('Invalid Desktop deployment job');
      yield job;
    }
    if (entries.length < size) return;
  }
}
