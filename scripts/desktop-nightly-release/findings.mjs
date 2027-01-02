// What the last daily look at known security findings says. It stops a build for
// one of two reasons, and names it: a finding is open, or nobody can tell.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPOSITORY } from './contract.mjs';

const WORKFLOW = 'security-checks.yaml';
const JOB = 'Findings register';
const OLDEST = 30 * 3_600_000;
/** The token of a workflow can't read the scan for secrets, so it is not here. */
const SOURCES = [
  'bun-audit',
  'gitleaks',
  'dependabot',
  'code-scanning',
  'risk-acceptances',
];
const RUNS = `actions/workflows/${WORKFLOW}/runs?branch=main&event=schedule&per_page=1`;

/** Its words name no finding, so a public log may show them. */
export class FindingsStop extends Error {}

/** Gets the register that the run has kept. It names no detail of a finding. */
export function registerOf(run) {
  const folder = mkdtempSync(join(tmpdir(), 'findings-'));
  try {
    execFileSync(
      'gh',
      [
        ...['run', 'download', String(run), '--repo', REPOSITORY],
        ...['--name', 'security-findings-register', '--dir', folder],
      ],
      { stdio: 'pipe', timeout: 60_000 }
    );
    return JSON.parse(
      readFileSync(join(folder, 'security-register.json'), 'utf8')
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const unclear = (why) =>
  new FindingsStop(`The security findings are not readable: ${why}`);
function need(isFine, why) {
  if (!isFine) throw unclear(why);
}

/** How many critical or high findings are open in a whole, recent register. */
async function openFindings(read, getRegister, now) {
  const { workflow_runs: runs } = await read(RUNS);
  const [run] = runs;
  need(
    run?.path === `.github/workflows/${WORKFLOW}` &&
      run.head_branch === 'main' &&
      run.event === 'schedule',
    'no daily look'
  );
  const age = now - Date.parse(run.created_at);
  need(age >= 0 && age <= OLDEST, 'the last look is too old');
  const { jobs, total_count: count } = await read(
    `actions/runs/${run.id}/jobs?per_page=100`
  );
  const found = jobs.filter(({ name }) => name === JOB);
  need(jobs.length === count && found.length === 1, 'the look is missing');
  need(found[0].status === 'completed', 'the look is not finished');
  const register = await getRegister(run.id);
  need(
    register?.format === 'tuturuuu-security-register/v1' &&
      register.sha === run.head_sha &&
      Array.isArray(register.blockers),
    'another form'
  );
  for (const source of SOURCES)
    need(
      register.coverage.some(
        (entry) => entry.source === source && entry.status === 'scanned'
      ),
      `${source} was not read`
    );
  const open = register.blockers.length;
  // The register and the job say the same, or one of them is wrong.
  need(
    found[0].conclusion === (open ? 'failure' : 'success'),
    'the look did not end well'
  );
  return open;
}

export async function assertFindings(read, now, getRegister = registerOf) {
  let open;
  try {
    open = await openFindings(read, getRegister, now);
  } catch (error) {
    throw error instanceof FindingsStop ? error : unclear('no answer');
  }
  if (open > 0)
    throw new FindingsStop(
      `Critical or high security findings are open: ${open}`
    );
}
