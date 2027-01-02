/** Starts a program that records the screen, and stops only that program. */
import { spawn } from 'node:child_process';

const LATE = Symbol('late');
const STARTED = Symbol('started');
const KILL_MS = 5000;

function within(promise, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(LATE), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * Resolves once the program says that it records. The result stops it, and
 * fails when the recording ended before that, was not finished without an
 * error or did not end in time.
 */
export async function startRecorder(command, args, { startMs, stopMs }) {
  const recorder = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = new Promise((resolve) => {
    recorder.on('error', (error) => resolve({ why: error.message }));
    recorder.on('exit', (code, signal) =>
      resolve({ finished: code === 0, why: `it ended with ${signal ?? code}` })
    );
  });
  const started = new Promise((resolve) => {
    let text = '';
    const read = (part) => {
      text = (text + part).slice(-1000);
      if (text.includes('Recording started')) resolve(STARTED);
    };
    recorder.stdout.on('data', read);
    recorder.stderr.on('data', read);
  });
  const kill = async () => {
    recorder.kill('SIGKILL');
    await within(ended, KILL_MS);
  };
  const first = await within(Promise.race([started, ended]), startMs);
  if (first !== STARTED) {
    await kill();
    const why = first === LATE ? 'it took too long' : first.why;
    throw new Error(`The screen recording did not start: ${why}`);
  }
  return async () => {
    if (recorder.exitCode !== null || recorder.signalCode !== null)
      throw new Error('The screen recording ended before the test');
    recorder.kill('SIGINT');
    const last = await within(ended, stopMs);
    if (last === LATE) {
      await kill();
      throw new Error('The screen recording did not stop in time');
    }
    if (!last.finished)
      throw new Error(`The screen recording was not finished: ${last.why}`);
  };
}
