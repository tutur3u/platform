// Stops a candidate that changes a protected file without a proof of main.
// ci-plan.yaml runs the copy of the base commit before the queue or a landing
// branch can turn green. main-queue-audit.yaml repeats the check after landing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  PRODUCT as product,
  PROTECTED as protectedFiles,
} from './queue-workflow-rules.mjs';

const REPOSITORY = 'tutur3u/platform';
const WAIT_MS = 60_000;

// main-queue-audit.yaml contains the same function, because it loads no files.
// Returns undefined when `head` changes no protected file of `base`. Otherwise
// it returns the evidence or throws. An error with `wait` can still resolve.
// `stage` is "pull", "queue" or "landed". A pull request does not land yet, so
// only the other two ask for an unchanged main.
// prettier-ignore
export async function workflowProof({ read, base, head, source, pull, before, stage }) {
  const full = 'tutur3u/platform';
  const path = '.github/workflows/queue-workflow-proof.yaml';
  const how = head => 'let someone else read the output of this command on a clean copy of main, then start the run that it prints: ' +
    'node scripts/ci/queue-workflow-proof.mjs ' + pull + ' ' + head + ' "<reader>"';
  const start = 'First ' + how(source);
  const again = 'Without a new push, ' + how(source);
  const renew = 'Push a new commit to #' + pull + ', then ' + how('<new head commit>');
  const rebase = 'Rebase #' + pull + ' onto main and push, then ' + how('<new head commit>');
  const commit = id => /^[0-9a-f]{40}$/.test(id);
  const some = files => files.slice(0, 5).join(', ') + (files.length > 5 ? ' and ' + (files.length - 5) + ' more' : '');

  // GitHub cuts a listing of the whole repository short. This one opens only the
  // folders that differ, so it is complete.
  const folders = new Map();
  async function open(id) {
    if (!id) return new Map();
    if (!folders.has(id)) {
      if (folders.size >= 1500) throw new Error('Too many changed folders to compare');
      const listing = await read('git/trees/' + id);
      if (listing.truncated !== false || !Array.isArray(listing.tree)) throw new Error('Incomplete file listing');
      folders.set(id, new Map(listing.tree.map(row => [row.path, row])));
    }
    return folders.get(id);
  }
  async function differ(left, right, wanted, parent = '') {
    const [a, b] = await Promise.all([open(left), open(right)]);
    const found = [];
    const key = row => row && row.mode + ' ' + row.type + ' ' + row.sha;
    const folder = row => row?.type === 'tree';
    for (const name of new Set([...a.keys(), ...b.keys()])) {
      const sides = [a.get(name), b.get(name)];
      if (key(sides[0]) === key(sides[1]) || !wanted(parent + name)) continue;
      if (sides.some(folder))
        found.push(...await differ(...sides.map(row => folder(row) ? row.sha : ''), wanted, parent + name + '/'));
      if (sides.some(row => row && !folder(row))) found.push(parent + name);
    }
    return found;
  }
  // These files and the folders above them.
  function within(files) {
    const all = new Set(files);
    for (const file of files)
      for (let at = file.indexOf('/'); at > 0; at = file.indexOf('/', at + 1)) all.add(file.slice(0, at));
    return path => all.has(path);
  }

  const edited = new Set(await differ(base, head, within(protectedFiles)));
  const changed = protectedFiles.filter(file => edited.has(file));
  if (!changed.length) return undefined;
  function must(ok, reason, advice, wait = false) {
    if (ok) return;
    throw Object.assign(new Error('Workflow changed in queue candidate: ' + changed.join(', ') +
      '. Only main can check such a change, and ' + reason + '. ' + advice), { wait });
  }

  // A proof is valid for 30 days. Before landing the limits are narrower, so that
  // nothing expires between both checks. Every page must agree on the total.
  const [days, limit] = stage === 'landed' ? [30, 500] : [29, 400];
  const oldest = before - days * 86_400_000;
  const since = new Date(oldest).toISOString().slice(0, 19) + 'Z';
  const rows = [];
  for (let page = 1, total = 1; rows.length < total; page++) {
    const listing = await read('actions/workflows/queue-workflow-proof.yaml/runs?event=workflow_dispatch&branch=main&created=' +
      encodeURIComponent('>=' + since) + '&per_page=100&page=' + page);
    const batch = listing.workflow_runs;
    must(Array.isArray(batch) && listing.total_count <= limit && (page === 1 || listing.total_count === total) &&
      batch.length === Math.min(100, listing.total_count - rows.length), 'the list of proofs is incomplete', 'Try again');
    total = listing.total_count;
    rows.push(...batch);
  }
  const title = 'Queue workflow proof: #' + pull + ' ' + source;
  const runs = rows.filter(run => run.display_title === title && !(Date.parse(run.created_at) > before));
  must(runs.length > 0, 'its proof is missing', start, true);
  // A new run on a later main replaces the ones before. Only the newest counts.
  const run = runs.reduce((a, b) => b.id > a.id ? b : a);
  must(runs.filter(other => other.head_sha === run.head_sha).length === 1,
    'there is more than one proof for this commit on the same main', renew);
  // The name of a run is free text. Its file, ID and commit are not.
  const definition = await read('actions/workflows/queue-workflow-proof.yaml');
  const writer = actor => actor?.id === 81307469 && actor.type === 'User';
  must(definition.path === path && Number.isSafeInteger(definition.id) && run.workflow_id === definition.id &&
    run.path === path && run.event === 'workflow_dispatch' && run.head_branch === 'main' &&
    run.repository?.full_name === full && run.head_repository?.full_name === full &&
    writer(run.actor) && writer(run.triggering_actor) && run.run_attempt === 1 &&
    Number.isSafeInteger(run.id) && Number.isSafeInteger(run.check_suite_id) &&
    commit(run.head_sha), 'the proof has the wrong origin', renew);
  const { status } = await read('compare/' + run.head_sha + '...main?per_page=1');
  must(['ahead', 'identical'].includes(status), 'the proof ran on a commit outside main', renew);
  must(run.status === 'completed', 'its proof is still running', 'Wait for run ' + run.id, true);
  must(run.conclusion === 'success', 'its proof failed', 'Read run ' + run.id + '. ' + renew);
  must(Date.parse(run.created_at) >= oldest && Date.parse(run.created_at) <= Date.parse(run.updated_at) &&
    Date.parse(run.updated_at) <= before, 'its proof is too old or too late', again);
  const { jobs, total_count } = await read('actions/runs/' + run.id + '/attempts/1/jobs?per_page=100');
  const [job] = jobs;
  const steps = job?.steps?.filter(step => step.name === 'Compare the pull request with main') ?? [];
  must(total_count === 1 && jobs.length === 1 && job.name === 'Check the changed queue files' &&
    job.run_id === run.id && job.run_attempt === 1 && job.head_sha === run.head_sha && job.conclusion === 'success' &&
    steps.length === 1 && steps[0].conclusion === 'success', 'its proof did not finish the comparison', renew);

  const check = await read('check-runs/' + String(job.check_run_url).split('/').at(-1));
  must(Number.isSafeInteger(check.id) && job.check_run_url === 'https://api.github.com/repos/' + full + '/check-runs/' + check.id &&
    check.app?.id === 15368 && check.name === job.name && check.head_sha === run.head_sha &&
    check.check_suite?.id === run.check_suite_id && check.status === 'completed' && check.conclusion === 'success' &&
    Date.parse(check.completed_at) <= before, 'the check of its proof has the wrong origin, result or time', renew);

  // The reader saw every file that `source` changes. What lands must be exactly
  // that: the same contents, and no other file.
  const { merge_base_commit } = await read('compare/' + run.head_sha + '...' + source + '?per_page=1');
  must(commit(merge_base_commit?.sha), 'GitHub does not show where #' + pull + ' started', 'Try again');
  const listed = await differ(merge_base_commit.sha, source, () => true);
  const other = await differ(source, head, within(listed));
  must(!other.length, 'its proof covers other contents of ' + some(other), rebase);
  const seen = new Set(listed);
  const extra = (await differ(base, head, () => true)).filter(file => !seen.has(file));
  must(!extra.length, 'its proof does not cover ' + some(extra), rebase);
  // And it lands on a main that executes the same files as in the proof.
  const moved = stage === 'pull' ? [] : await differ(run.head_sha, base, file => !product.test(file));
  must(!moved.length, 'main has changed ' + some(moved) + ' since the proof', again);
  return { run, job, changed };
}

const git = (args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const changedFiles = (base, head) =>
  git([
    'diff',
    '--no-renames',
    '--name-only',
    base,
    head,
    '--',
    ...protectedFiles,
  ])
    .split('\n')
    .filter(Boolean);

/** The commits of a candidate that change a protected file, oldest first. */
function changes(env) {
  if (env.EVENT_NAME === 'pull_request') {
    // GitHub's merge commit. Its first parent is the base it was built on.
    const [base] = git(['show', '-s', '--format=%P', env.HEAD])
      .trim()
      .split(' ');
    return [
      { base, head: env.HEAD, pull: env.PULL_REQUEST, source: env.PULL_HEAD },
    ];
  }
  let parent = env.BASE;
  return git(['rev-list', '--reverse', '--parents', `${env.BASE}..${env.HEAD}`])
    .trim()
    .split('\n')
    .map((row) => {
      const [head, base, extra] = row.split(' ');
      if (base !== parent || extra) throw new Error('Expected a linear queue');
      parent = head;
      const title = git(['show', '-s', '--format=%s', head]).trim();
      return { base, head, pull: /\(#([1-9]\d*)\)$/u.exec(title)?.[1] };
    });
}

export async function gate(env, read, { now = Date.now, sleep } = {}) {
  const proofs = [];
  for (const change of changes(env)) {
    const files = changedFiles(change.base, change.head);
    if (!files.length) continue;
    if (!['pull_request', 'merge_group'].includes(env.EVENT_NAME))
      throw new Error(
        `${files.join(', ')} cannot land directly. Open a pull request and follow "Changing a queue workflow" in apps/docs/build/devops/github-actions-runbook.mdx`
      );
    if (!change.pull)
      throw new Error(`No pull request found for ${change.head}`);
    const source =
      change.source ??
      git(['ls-remote', 'origin', `refs/pull/${change.pull}/head`]).slice(
        0,
        40
      );
    const deadline = now() + WAIT_MS;
    for (;;) {
      try {
        const proof = await workflowProof({
          ...change,
          source,
          read,
          before: now(),
          stage: env.EVENT_NAME === 'pull_request' ? 'pull' : 'queue',
        });
        if (!proof) throw new Error('Git and GitHub disagree about the change');
        proofs.push(proof);
        break;
      } catch (error) {
        if (!error.wait || now() >= deadline) throw error;
        console.log(error.message);
        await sleep(15_000);
      }
    }
  }
  return proofs;
}

async function main(env) {
  const read = async (path) => {
    const response = await fetch(
      `https://api.github.com/repos/${REPOSITORY}/${path}`,
      {
        headers: { authorization: `Bearer ${env.GITHUB_TOKEN}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    const proofs = await gate(env, read, { sleep });
    for (const { run, changed } of proofs)
      console.log(`Run ${run.id} proves ${changed.join(', ')}`);
  } catch (error) {
    console.log(`::error::${String(error.message).replace(/\s+/gu, ' ')}`);
    process.exitCode = 1;
  }
}

// Node resolves links in import.meta.url. An unresolved path would skip the gate.
if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  await main(process.env);
