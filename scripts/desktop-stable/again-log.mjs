// How macOS was asked to open the app again after it was put in Applications, as
// macOS's own log tells it.
import { spawnSync } from 'node:child_process';

/** The step that outlives the app and looks whether it has come back. */
export const isLookingAfter = (programs, program) =>
  programs
    .split('\n')
    .some(
      (line) => /^\s*\d+\s+\/bin\/sh -c /u.test(line) && line.includes(program)
    );

const two = (value) => String(value).padStart(2, '0');
/** The time of this Mac, as its log writes it. */
export function stampOf(time) {
  const date = new Date(time);
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()];
  const clock = [date.getHours(), date.getMinutes(), date.getSeconds()];
  return `${day.map(two).join('-')} ${clock.map(two).join(':')}`;
}

/** The three kinds of lines that `readRestart` needs, or nothing. */
export function logSince(time) {
  const words = [
    'DEATH: Unregister, removing',
    '_LSLaunchRB(',
    'matched already',
  ];
  const { stdout } = spawnSync(
    '/usr/bin/log',
    [
      ...['show', '--start', stampOf(time), '--style', 'compact', '--info'],
      '--predicate',
      `subsystem == "com.apple.launchservices" AND (${words
        .map((word) => `eventMessage CONTAINS "${word}"`)
        .join(' OR ')})`,
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 60_000 }
  );
  return String(stdout ?? '');
}

const timeOf = (line) => Date.parse(line.slice(0, 23).replace(' ', 'T'));
/**
 * `waited`: how long after macOS had let go of the ended app the first request
 *   came, in milliseconds. Below zero it came too early. Null if the log has not
 *   both.
 * `requests`: how often macOS was asked to open the app.
 * `refused`: how often it still counted the ended one as running.
 */
export function readRestart(log, pid, id) {
  const lines = log.split('\n');
  const ended = lines.find(
    (line) =>
      line.includes('DEATH: Unregister, removing') &&
      line.includes(` pid=${pid} `)
  );
  const asked = lines.filter((line) => line.includes(`_LSLaunchRB(${id} `));
  const waited = ended && asked[0] ? timeOf(asked[0]) - timeOf(ended) : NaN;
  return {
    waited: Number.isNaN(waited) ? null : waited,
    requests: asked.length,
    refused: lines.filter((line) => line.includes('matched already')).length,
  };
}
