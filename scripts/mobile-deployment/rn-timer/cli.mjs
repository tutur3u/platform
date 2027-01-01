#!/usr/bin/env node
// Entry of the internal upload timer. The workflows take this folder out of the
// approved commit and run it inside a full checkout:
//   cli.mjs decide|start|follow   the timer, for PLATFORM
//   cli.mjs admit|confirm         the delivery run that the timer started
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { repository } from './check.mjs';
import {
  attemptName,
  PLATFORMS,
  REPOSITORY,
  Stop,
  stopUnless,
} from './facts.mjs';
import { githubClient } from './github.mjs';
import { guard } from './guard.mjs';
import { decide, follow, start } from './timer.mjs';

const { env } = process;
const output = (values) =>
  appendFileSync(
    env.GITHUB_OUTPUT,
    Object.entries(values)
      .map(([name, value]) => `${name}=${value}\n`)
      .join('')
  );
/** One plain record per upload and per stop. It names commits and files only. */
const note = (text) => {
  console.log(text);
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
};

async function main(command) {
  const repositoryId = Number(env.GITHUB_REPOSITORY_ID);
  stopUnless(
    env.GITHUB_REPOSITORY === REPOSITORY &&
      env.GITHUB_REF === 'refs/heads/main' &&
      env.GITHUB_RUN_ATTEMPT === '1' &&
      env.GH_TOKEN &&
      Number.isSafeInteger(repositoryId),
    'This is not a first attempt on main of the repository.'
  );
  const base = {
    env,
    git: repository(process.cwd()),
    github: githubClient({ token: env.GH_TOKEN }),
    now: Date.now(),
    repositoryId,
    runId: Number(env.GITHUB_RUN_ID),
    asked: Number(env.STEP_STARTED) * 1000,
  };
  if (command === 'admit' || command === 'confirm') {
    const { platform, source, approved } = await guard(base, {
      upload: command === 'confirm',
    });
    return note(
      `${command === 'admit' ? 'Admitted' : 'Go for the upload'}: ${platform}, commit ${source}, approved commit ${approved}.`
    );
  }
  const { PLATFORM: platform, HOLD: hold } = env;
  stopUnless(PLATFORMS.includes(platform), 'Unknown platform.');
  const context = { ...base, platform, hold, control: env.GITHUB_SHA };
  if (command === 'decide') {
    stopUnless(env.GITHUB_EVENT_NAME === 'schedule', 'Not a timed run.');
    const record = await decide(context);
    mkdirSync(dirname(env.RECORD_FILE), { recursive: true });
    writeFileSync(env.RECORD_FILE, `${JSON.stringify(record, null, 2)}\n`);
    output({ record: attemptName(platform), source: record.source });
    return note(
      `Chosen for ${platform}: commit ${record.source}, approved commit ${record.approved}.`
    );
  }
  const { SOURCE: source } = env;
  if (command === 'start') {
    const run = await start({ ...context, source });
    output({ run });
    return note(
      `Started: https://github.com/${REPOSITORY}/actions/runs/${run}`
    );
  }
  stopUnless(command === 'follow', 'Unknown command.');
  await follow({ ...context, source, deliveryRun: Number(env.DELIVERY_RUN) });
  note(`Uploaded: ${platform}, commit ${source}.`);
}

try {
  await main(process.argv[2]);
} catch (error) {
  const reason =
    error instanceof Stop ? error.message : 'An unexpected error; see the log.';
  if (!(error instanceof Stop)) console.error(error);
  note(`Stopped${env.PLATFORM ? ` for ${env.PLATFORM}` : ''}: ${reason}`);
  if (env.SOURCE_SHA || env.SOURCE)
    note(`Commit: ${env.SOURCE_SHA || env.SOURCE}`);
  if (!error.quiet) {
    console.error(
      `::error title=Internal upload stopped::${reason.split('\n')[0]}`
    );
    process.exitCode = 1;
  }
}
