#!/usr/bin/env node
/**
 * Logs on a habit on the iPhone simulator, without a connection, across a
 * restart, and together with a second device. A second run uses a server that
 * adds a repeated entry again, which must be noticed. Then it takes pictures of
 * the screens on an iPhone and an iPad.
 *
 *   run-habits.mjs <test folder> <evidence folder>
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { habitsServer } from './habits-server.mjs';
import { ios } from './ios.mjs';
import { startStandIn } from './stand-in.mjs';

const [build, folder] = process.argv.slice(2);
if (!build || !folder)
  throw new Error('Expected the test folder and an evidence folder.');
const evidence = path.resolve(folder);
mkdirSync(evidence, { recursive: true });
const device = (test, family) =>
  ios({
    build: path.resolve(build),
    tests: `AccountCheckTests/HabitsCheckTests/${test}`,
    family,
  });

async function scenario(name, phone, options) {
  const habits = habitsServer(options);
  let readings = {};
  let stopRecording = async () => {};
  await phone.prepare();
  phone.appearance('light');
  const server = await startStandIn({
    answerFirst: habits.answer,
    onStep: async (what, body) => {
      console.log(
        `${new Date().toISOString()} ${name}: ${what} ${what === 'readings' ? '' : body}`
      );
      if (what === 'readings') readings = JSON.parse(body);
      else if (what === 'start')
        stopRecording = await phone.record(path.join(evidence, `${name}.mp4`));
      else if (what === 'picture')
        phone.picture(path.join(evidence, `${name}-${body}.png`));
      else if (what === 'appearance') phone.appearance(body);
      else await habits.steps[what]?.(body);
    },
  });
  habits.connect(server.port, server.open('first').access_token);
  let problem = null;
  try {
    await phone.use();
  } catch (error) {
    problem = error;
  }
  await stopRecording();
  await server.stop();
  writeFileSync(
    path.join(evidence, `${name}.json`),
    `${JSON.stringify({ log: server.log, problems: habits.problems, readings }, null, 2)}\n`
  );
  writeFileSync(path.join(evidence, `${name}.log`), phone.log());
  if (problem) {
    phone.picture(path.join(evidence, `${name}-failed.png`));
    console.log(phone.log().slice(-15_000));
  }
  return { problem, problems: habits.problems };
}

const lines = [];
const phone = device('testHabits', 'iPhone');
const good = await scenario('normal', phone, {});
if (good.problem)
  lines.push(`- Wrong: ${good.problem.message}`, ...good.problems);
let failed = good.problem !== null;
if (!failed) {
  const bad = await scenario('forgets-keys', phone, { forgetKeys: true });
  const noticed = bad.problems.some((text) => /^The second device/u.test(text));
  lines.push(
    noticed
      ? '- With a server that adds a repeated entry again, the check fails as it must.'
      : '- Proves nothing: an entry that was added twice was not noticed'
  );
  failed = !noticed;
}
phone.stop();
for (const family of ['iPhone', 'iPad']) {
  const shown = device('testLook', family);
  const { problem } = await scenario(family.toLowerCase(), shown, {
    several: true,
  });
  shown.stop();
  if (!problem) continue;
  lines.push(`- Pictures of the ${family} are missing: ${problem.message}`);
  failed = true;
}
const summary = [
  `### Habits on the iPhone simulator with a second device: ${failed ? 'failed' : 'passed'}`,
  '',
  ...lines,
  '',
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (failed) process.exitCode = 1;
