import { uptime } from 'node:os';
import { processStartedAt } from '../cli-instance';
import { running } from './local-speech';

/**
 * Which Lumen writes a file: its process number and when that process began, in seconds. The number alone is not enough,
 * because after a crash any other program can get it. `0` where the system does not say when.
 */
const FILE = /^([0-9a-f-]{36})\.(\d+)-(\d+)\.(sound|part)$/;

const began = (pid: number) => {
  try {
    const time = Date.parse(processStartedAt(pid) ?? '');
    return Number.isFinite(time) ? Math.floor(time / 1000) : undefined;
  } catch {
    return undefined;
  }
};
let mine: number | undefined;

export const ownName = (id: string, kind: 'sound' | 'part') => `${id}.${process.pid}-${mine ??= began(process.pid) ?? 0}.${kind}`;

/** `written` is when the file changed last. `others`: a Lumen that still runs, and not this one, has it. */
export function ownerOf(name: string) {
  const [, id, number, since, kind] = FILE.exec(name) ?? [];
  if (!id) return undefined;
  const pid = Number(number);
  return {
    id, kind: kind as 'sound' | 'part',
    others(written: number) {
      if (pid === process.pid || !running(pid)) return false;
      // Without a time, only what was written before the Mac started is surely left over.
      if (since === '0') return written > Date.now() - uptime() * 1000 - 60_000;
      const now = began(pid);
      return now === undefined || now === Number(since);
    },
  };
}
