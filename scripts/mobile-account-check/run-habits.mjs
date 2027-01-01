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
import { habitsServer, secondDeviceNoticed } from './habits-server.mjs';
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
  let readings = {};
  let stopRecording = async () => {};
  const since = Date.now();
  try {
    await phone.prepare();
  } catch (error) {
    // The other results and the summary must still be written.
    console.log(`${name}: not prepared: ${error.message}`);
    return { problem: error, problems: [] };
  }
  // Made after the phone is ready, so that both are on the same day.
  const habits = habitsServer(options);
  const day = new Date().toISOString().slice(0, 10);
  const handle = async (what, body) => {
    if (what === 'readings') readings = JSON.parse(body);
    else if (what === 'start')
      stopRecording = await phone.record(path.join(evidence, `${name}.mp4`));
    else if (what === 'picture')
      phone.picture(path.join(evidence, `${name}-${body}.png`));
    else if (what === 'appearance') phone.appearance(body);
    else await habits.steps[what]?.(body);
  };
  const server = await startStandIn({
    answerFirst: habits.answer,
    onStep: async (what, body) => {
      const text = what === 'readings' ? '' : body;
      const began = Date.now();
      console.log(`${new Date().toISOString()} ${name}: ${what} ${text}`);
      try {
        await handle(what, body);
      } catch (error) {
        const seconds = (Date.now() - began) / 1000;
        console.log(`${name}: ${what} ${text} failed after ${seconds} s`);
        // The server answers with an error, which fails the UI test.
        throw error;
      }
    },
  });
  habits.connect(server.port, server.open('first').access_token);
  let problem = null;
  try {
    await phone.use();
  } catch (error) {
    problem = error;
  }
  await stopRecording().catch((error) => {
    console.log(`${name}: ${error.message}`);
    problem ??= error;
  });
  await server.stop();
  writeFileSync(
    path.join(evidence, `${name}.json`),
    `${JSON.stringify({ log: server.log, problems: habits.problems, readings }, null, 2)}\n`
  );
  writeFileSync(path.join(evidence, `${name}.log`), phone.log());
  if (problem) {
    if (new Date().toISOString().slice(0, 10) !== day)
      console.log(`${name}: a new day began, which changes what is shown`);
    console.log(phone.log().slice(-15_000));
    // What is missing here must not hide the failure itself.
    for (const keep of [
      () => phone.picture(path.join(evidence, `${name}-failed.png`)),
      () => {
        const crashes = phone.crashes(since);
        console.log(`${name}: ${crashes.length} crashes of the app`);
        writeFileSync(
          path.join(evidence, `${name}-crashes.json`),
          `${JSON.stringify(crashes, null, 2)}\n`
        );
      },
    ])
      try {
        keep();
      } catch (error) {
        console.log(`${name}: ${error.message}`);
      }
  }
  return { problem, problems: habits.problems };
}

/** A simulator that does not stop changes none of the results. */
function stop(phone) {
  try {
    phone.stop();
  } catch (error) {
    console.log(`Not stopped: ${error.message}`);
  }
}

const lines = [];
const phone = device('testHabits', 'iPhone');
const good = await scenario('normal', phone, {});
if (good.problem)
  lines.push(`- Wrong: ${good.problem.message}`, ...good.problems);
let failed = good.problem !== null;
if (!failed) {
  const bad = await scenario('forgets-keys', phone, { forgetKeys: true });
  const noticed = secondDeviceNoticed(bad.problems);
  lines.push(
    noticed
      ? '- With a server that adds a repeated entry again, the check fails as it must.'
      : '- Proves nothing: an entry that was added twice was not noticed'
  );
  failed = !noticed;
}
stop(phone);
for (const family of ['iPhone', 'iPad']) {
  const shown = device('testLook', family);
  const { problem } = await scenario(family.toLowerCase(), shown, {
    several: true,
  });
  stop(shown);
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
