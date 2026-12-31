// Reads artifacts of main's own Test runs. Artifact lists cover the whole
// repository, so each entry is checked for the branch and repository it is from.
const { execFileSync } = require('node:child_process');
const { maxBytes } = require('./unit-test-store');

const api = 'https://api.github.com/repos/tutur3u/platform/actions/';
const listBytes = 4 * 1024 * 1024;

// Reads one bounded member from memory and never extracts archive paths.
const unzip = `
import io, sys, zipfile
limit = int(sys.argv[1])
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    entries = archive.infolist()
    if len(entries) != 1 or entries[0].filename != sys.argv[2] or entries[0].file_size > limit:
        raise ValueError('Invalid archive')
    with archive.open(entries[0]) as member:
        sys.stdout.buffer.write(member.read(limit + 1))
`;

function client(token, send = fetch) {
  if (!token) throw new Error('Missing token');
  async function get(target, limit) {
    const response = await send(api + target, {
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) throw new Error('GitHub answered ' + response.status);
    const chunks = [];
    let bytes = 0;
    for await (const part of response.body) {
      bytes += part.byteLength;
      if (bytes > limit) throw new Error('GitHub response too large');
      chunks.push(part);
    }
    return Buffer.concat(chunks, bytes);
  }
  const json = async (target) => JSON.parse(await get(target, listBytes));

  // Newest run first. `complete` is false if older entries were cut off.
  async function mainArtifacts(name) {
    const { artifacts, total_count: total } = await json(
      'artifacts?per_page=100&name=' + name
    );
    if (!Array.isArray(artifacts) || !Number.isInteger(total))
      throw new Error('Invalid artifact list');
    const own = artifacts.filter(
      ({ name: found, expired, workflow_run: run }) =>
        found === name &&
        !expired &&
        run?.head_branch === 'main' &&
        run.head_repository_id === run.repository_id
    );
    own.sort((a, b) => b.workflow_run.id - a.workflow_run.id);
    return { own, all: artifacts, complete: total <= artifacts.length };
  }

  // The Test runs of pushes to main since a time, newest first, at most 100.
  async function mainRuns(since) {
    const { workflow_runs: runs } = await json(
      'workflows/turbo-unit-tests.yaml/runs?branch=main&event=push&exclude_pull_requests=true&per_page=100&created=' +
        encodeURIComponent('>=' + new Date(since).toISOString())
    );
    if (!Array.isArray(runs)) throw new Error('Invalid run list');
    return runs.sort((a, b) => b.id - a.id);
  }

  // All runs that wait for a machine or have started, of every workflow.
  async function openRuns() {
    const lists = await Promise.all(
      ['queued', 'in_progress'].map((status) =>
        json('runs?exclude_pull_requests=true&per_page=100&status=' + status)
      )
    );
    for (const { workflow_runs: runs, total_count: total } of lists)
      if (!Array.isArray(runs) || !(total <= runs.length))
        throw new Error('Not all open runs can be listed');
    return lists.flatMap(({ workflow_runs: runs }) => runs);
  }

  async function jobs(run) {
    const { jobs: found, total_count: total } = await json(
      'runs/' + Number(run) + '/jobs?per_page=100'
    );
    if (!Array.isArray(found) || !(total <= found.length))
      throw new Error('Not all jobs can be listed');
    return found;
  }

  async function download(artifact, member) {
    const data = await get(
      'artifacts/' + Number(artifact.id) + '/zip',
      maxBytes
    );
    return execFileSync(
      'python3',
      ['-I', '-c', unzip, String(maxBytes), member],
      { input: data, maxBuffer: maxBytes + 1024, timeout: 30000 }
    );
  }
  return { mainArtifacts, mainRuns, openRuns, jobs, download };
}

module.exports = { client };
