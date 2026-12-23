// Ends processes a test started, and no others. Never by name or search text: only a number and start time that
// were recorded while the process was known to be the test's own, and that still agree right before each signal.
import { isAbsolute } from 'node:path';
import { until } from './start-helpers';

export interface OwnProcess { pid: number; start: string; command: string }
type Row = OwnProcess & { parent: number; ended: boolean };

const START = /^\w{3} \w{3} \d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/;
const env = { ...process.env, LC_ALL: 'C' };
const words = (text: string) => text.trim().split(/\s+/).join(' ');
const key = ({ pid, start }: OwnProcess) => `${pid} ${start}`;

/** Every process, to look at. Throws when the list cannot be read. */
function table(): Row[] {
  const run = Bun.spawnSync(['ps', '-A', '-ww', '-o', 'pid=,ppid=,stat=,lstart=,command='], { env, stdout: 'pipe', stderr: 'ignore' });
  const rows = run.stdout.toString().split('\n').flatMap((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+((?:\S+\s+){4}\d{4})(?:\s+(.*))?$/.exec(line);
    return found ? [{ pid: Number(found[1]), parent: Number(found[2]), ended: found[3]!.startsWith('Z'), start: words(found[4]!), command: found[5] ?? '' }] : [];
  });
  if (run.exitCode !== 0 || !rows.length) throw new Error('The list of processes cannot be read.');
  return rows;
}

const startOf = (pid: number) => words(Bun.spawnSync(['ps', '-ww', '-o', 'lstart=', '-p', String(pid)], { env, stdout: 'pipe', stderr: 'ignore' }).stdout.toString());

function checked(own: OwnProcess) {
  if (!Number.isSafeInteger(own.pid) || own.pid < 2 || own.pid === process.pid || !START.test(own.start)) {
    throw new Error(`Not a recorded process: number ${own.pid}, start ${JSON.stringify(own.start)}.`);
  }
  return own;
}

/** Records a process the test knows by its number. A number that is missing, or that no process has, ends the test. */
export function recorded(pid: number | undefined): OwnProcess {
  return checked({ pid: pid ?? 0, start: pid && pid > 1 ? startOf(pid) : '', command: '' });
}

/** Signals a recorded process, if its number still belongs to it. */
export function signalOwn(own: OwnProcess, signal: 'SIGSTOP' | 'SIGTERM' | 'SIGKILL') {
  const { pid, start } = checked(own);
  if (startOf(pid) !== start) return;
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

/** Commands of other processes that name this folder. Only for looking: what is found here is never signalled. */
export function naming(folder: string) {
  if (!isAbsolute(folder) || !folder.includes('lumen-test-')) throw new Error(`Not the folder of a test: ${JSON.stringify(folder)}.`);
  return table().filter((row) => !row.ended && row.pid !== process.pid && row.command.includes(folder)).map(({ pid, command }) => `${pid} ${command}`);
}

/**
 * Records a child of this test, and from then on everything that starts below it, by parent number. A process
 * keeps its record when its parent ends first. `folder` is what the commands of the run name.
 */
export function recordFrom(child: { pid: number }, folder: string) {
  const own = new Map<string, OwnProcess>();
  const add = ({ pid, start, command }: Row) => own.set(`${pid} ${start}`, checked({ pid, start, command }));
  const first = table().find(({ pid }) => pid === child.pid);
  if (first?.parent !== process.pid) throw new Error(`Process ${child.pid} is not a child of this test.`);
  add(first);

  /** Looks once, and returns what is recorded and still runs. */
  const look = () => {
    const rows = table().filter((row) => !row.ended);
    const running = new Set(rows.filter((row) => own.has(key(row))).map(({ pid }) => pid));
    for (let before = -1; before !== running.size;) {
      before = running.size;
      for (const row of rows) if (running.has(row.parent) && !running.has(row.pid) && row.pid !== process.pid) { add(row); running.add(row.pid); }
    }
    return rows.filter((row) => running.has(row.pid));
  };
  let failed: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = () => { timer = setTimeout(() => { try { look(); again(); } catch (error) { failed = error; } }, 250); };
  again();

  return {
    look,
    /** Ends what was recorded and returns it. Throws when something of the run is left that was not recorded, and names it. */
    async end() {
      clearTimeout(timer);
      const held = new Map<string, OwnProcess>();
      try {
        // Held first, so none can start another one while the others are looked up.
        for (let more = true; more;) {
          const next = look().filter((row) => !held.has(key(row)));
          more = next.length > 0;
          for (const row of next) { held.set(key(row), row); signalOwn(row, 'SIGSTOP'); }
        }
      } finally {
        for (const row of held.values()) signalOwn(row, 'SIGKILL');
      }
      if (failed) throw failed;
      const gone = await until(() => !look().length && !naming(folder).length, 5_000);
      if (!gone) throw new Error(`Left by the run and not ended, because it was not recorded or would not end:\n${[...look().map(({ pid, command }) => `${pid} ${command}`), ...naming(folder)].join('\n')}`);
      return [...held.values()];
    },
  };
}
