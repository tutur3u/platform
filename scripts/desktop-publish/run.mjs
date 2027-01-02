import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import { CHECKSUMS } from '../desktop-nightly/release-files.mjs';
import { PUBLIC, RELEASE } from '../desktop-stable/contract.mjs';
import { engine as pinned } from '../desktop-stable/engine-pin.mjs';
import {
  checkApp,
  LicenceStop,
  readApp,
} from '../desktop-stable/licence-check.mjs';
import { SEALED } from '../desktop-stable/transport.mjs';
import {
  DESKTOP_BUCKET,
  planDesktop,
  STEPS,
} from '../lumen-packs/desktop.stable.mjs';
import { target } from '../lumen-packs/desktop.rollback.mjs';
import { bucket } from '../lumen-packs/upload.mjs';
import {
  checkOpened,
  checkSources,
  decision,
  digest,
  source,
} from './approval.mjs';
import { github } from './github.mjs';
import { cutoff, deadline } from './deadline.mjs';
import { checkReceipt, readBuild } from './proof.mjs';
import { pack, publicBytes, restore, snapshot } from './state.mjs';

const env = process.env;
const step = process.argv[2];
async function run() {
  const root = env.RUNNER_TEMP;
  const directory = join(root, 'journal');
  const record = join(root, 'record.json');
  if (step === 'record') {
    console.log('Rollback SHA-256', await pack(directory, record));
    return;
  }
  const request = {
    approval: env.APPROVAL,
    tools: env.GITHUB_SHA,
    mode: env.MODE,
    claim: env.CLAIM,
    run: env.ORIGIN_RUN,
    checked_run: env.CHECKED_RUN,
  };
  const value = decision(env.DESKTOP_PUBLICATION, request);
  delete env.DESKTOP_PUBLICATION;
  const end = cutoff(value.until, env.PUBLICATION_STARTED);
  const gate = deadline(end);
  gate.active();
  if (step === 'complete') return gate.active();
  await execute(value, request, gate, root, directory, record, end);
  gate.active();
}
async function execute(
  value,
  request,
  { request: fetchInTime, active, guard },
  root,
  directory,
  record,
  end
) {
  const folder = join(root, 'release');
  const path = 'actions/runs/' + request.run;
  const writer = env.DESKTOP_DOWNLOADS_WRITER;
  const token = env.GH_TOKEN;
  delete env.DESKTOP_DOWNLOADS_WRITER;
  delete env.GH_TOKEN;
  function storage() {
    const { account, id, value: secret } = JSON.parse(writer);
    assert.equal(
      digest(account),
      'ac6edd78f131f8d9525552eb1c41de851a762908fdbea36c2870c16242c87e94'
    );
    const send = bucket({
      account,
      send: fetchInTime,
      token: { id, value: secret },
      name: DESKTOP_BUCKET,
    });
    return guard(send, value.mode);
  }
  const read = (path) => github(path, fetchInTime, token);
  if (step === 'admit') {
    assert.ok(Date.now() <= Date.parse(value.latest_start));
    if (value.mode === 'rollback') {
      const origin = await read(path);
      active();
      assert.equal(origin.repository.full_name, 'tutur3u/platform');
      assert.equal(
        origin.path,
        '.github/workflows/desktop-stable-publish.yaml'
      );
      assert.equal(origin.head_branch, 'main');
      assert.equal(origin.run_attempt, 1);
      assert.equal(origin.status, 'completed');
      assert.equal(String(origin.id), request.run);
      return;
    }

    await readBuild(value, read);
    assert.ok(Date.now() <= Date.parse(value.latest_start));
    return;
  }
  if (step === 'restore') {
    assert.equal(value.mode, 'rollback');
    return restore(
      await readFile(record),
      value,
      directory,
      storage(),
      fetchInTime
    );
  }
  assert.equal(value.mode, 'publish');
  if (step === 'verify') {
    const sums = checkReceipt(
      await readFile(join(root, 'receipt', 'stable-receipt.json')),
      value,
      value.checked_run ? await readBuild(value, read) : undefined
    );
    const probe = await fetchInTime(PUBLIC.releases + 'native/releases.json', {
      method: 'OPTIONS',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(probe.status, 405);
    assert.equal(probe.headers.get('allow'), 'GET, HEAD');
    await checkSources(value, fetchInTime);
    active();
    await appendFile(
      env.GITHUB_OUTPUT,
      'sealed=' + sums[SEALED] + '\ntar=' + sums.release_tar + '\n'
    );
    return;
  }
  if (step === 'open') {
    active();
    execFileSync(
      process.execPath,
      ['scripts/desktop-stable/transport.mjs', 'open-release'],
      {
        stdio: 'pipe',
        timeout: Math.max(1, Math.min(300000, end - Date.now())),
      }
    );
    return;
  }
  const approved = digest(await readFile(join(folder, CHECKSUMS)));
  const plan = await planDesktop(folder, approved);
  const proof = join(root, 'inspection');
  if (step === 'inspect') {
    const inspector = new URL('../desktop-stable/inspect.mjs', import.meta.url);
    assert.equal(
      digest(await readFile(inspector)),
      '1db581886312268b20887fb36963eaff6dda4449b5216c0af45ad13be4423f72'
    );
    const { inspectRelease } = await import(inspector.href);
    const app = await inspectRelease(folder, proof, { ...RELEASE, source });
    const { noticeHash } = await import(
      new URL('../desktop-stable/licences.mjs', import.meta.url).href
    );
    const engine = digest(await readFile(join(app, ENGINE)));
    assert.equal(
      digest(await readFile(join(proof, 'image', 'Tuturuuu.app', ENGINE))),
      engine
    );
    checkOpened(value.licence, plan, engine, noticeHash);
    checkApp(readApp(app, pinned.sha256));
    await appendFile(env.GITHUB_OUTPUT, 'approved=' + approved + '\n');
    return;
  }
  assert.equal(env.CHECKED, approved);
  if (step === 'snapshot')
    return snapshot(
      { ...plan, approved, directory },
      storage(),
      value,
      env.GITHUB_RUN_ID,
      fetchInTime
    );
  assert.ok(['files', 'feed', 'latest'].includes(step));
  const changes = await STEPS[step](plan, storage(), directory);
  assert.ok(
    changes.every(
      (line) =>
        line.startsWith('uploaded ') ||
        (step === 'files' && line.startsWith('unchanged '))
    )
  );
  for (const item of step === 'files' ? plan.items : [target(plan, step)])
    await publicBytes(item.path, item.bytes, fetchInTime);
}
try {
  await run();
} catch (error) {
  // Of other errors nothing is said: they could name what is protected.
  const why = error instanceof LicenceStop ? error.message : '';
  console.error('Stable publication stopped at', step, why);
  process.exitCode = 1;
}
