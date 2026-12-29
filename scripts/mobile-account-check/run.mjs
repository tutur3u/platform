#!/usr/bin/env node
/**
 * Lets two made-up people use the app on one phone, twice: with a correct
 * server, which must pass, and with one that gives the second person the first
 * one's lists, which must be noticed.
 *
 *   run.mjs <android|ios> <built app or test folder> <evidence folder>
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { android, named } from './android.mjs';
import { ios } from './ios.mjs';
import { judge } from './judge.mjs';
import { startStandIn } from './stand-in.mjs';

const [platform, build, folder] = process.argv.slice(2);
if (!['android', 'ios'].includes(platform) || !build || !folder)
  throw new Error('Expected android or ios, the build and an evidence folder.');
const evidence = path.resolve(folder);
mkdirSync(evidence, { recursive: true });
const phone = { android, ios }[platform]({
  build: path.resolve(build),
  evidence,
});

async function scenario(name, mixUp) {
  let readings = {};
  let stopRecording = async () => {};
  const step = async (what, body) => {
    console.log(`${new Date().toISOString()} ${name}: ${what}`);
    if (what === 'readings') {
      readings = JSON.parse(body);
      return;
    }
    await stopRecording();
    stopRecording = async () => {};
    const part = { first: 1, second: 2 }[what];
    if (part)
      stopRecording = await phone.record(
        path.join(evidence, `${name}-${part}.mp4`)
      );
  };
  await phone.prepare();
  const server = await startStandIn({ mixUp, onStep: step });
  let problem;
  try {
    await phone.use(step);
  } catch (error) {
    problem = error;
  }
  await stopRecording().catch((error) => {
    problem ??= error;
  });
  await server.stop();
  writeFileSync(
    path.join(evidence, `${name}.json`),
    `${JSON.stringify({ log: server.log, readings }, null, 2)}\n`
  );
  for (const { at, route, person } of server.log)
    console.log(`${new Date(at).toISOString()} ${route} ${person ?? '-'}`);
  for (const [phase, seen] of Object.entries(readings))
    console.log(`${phase}: ${seen.map(({ text }) => named(text)).join(' ')}`);
  if (problem) {
    console.log(phone.log().slice(-15_000));
    throw problem;
  }
  return { ...judge({ log: server.log, readings }), readings };
}

const lines = [];
let failed = false;
try {
  const normal = await scenario('normal', false);
  for (const text of normal.problems) lines.push(`- Wrong: ${text}`);
  for (const text of normal.unproven) lines.push(`- Proves nothing: ${text}`);
  failed = normal.problems.length + normal.unproven.length > 0;
  lines.push(
    `- Seconds between the first person's last list and the second person's first request: ${normal.seconds}`,
    `- Screen readings after the second sign-in: ${normal.readings.second?.length}, after the restart: ${normal.readings.restart?.length}`
  );
  const mixedUp = await scenario('mixed-up', true);
  const noticed = ['after signing in', 'after a restart'].every((where) =>
    mixedUp.problems.includes(
      `The first person's text was on the second person's screen ${where}`
    )
  );
  lines.push(
    noticed
      ? '- With a server that mixes up the lists, the check fails as it must.'
      : '- Proves nothing: a server that mixes up the lists was not noticed'
  );
  failed ||= !noticed;
} catch (error) {
  failed = true;
  lines.push(`- The check broke: ${error.message.slice(0, 1500)}`);
}
const summary = [
  `### Two people on one ${platform === 'ios' ? 'iPhone simulator' : 'Android emulator'}: ${failed ? 'failed' : 'passed'}`,
  '',
  ...lines,
  '',
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (failed) process.exitCode = 1;
