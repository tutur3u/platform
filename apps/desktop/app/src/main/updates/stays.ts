import { readFileSync, writeFileSync } from 'node:fs';
import type { Stay } from '../../shared/update-stays.ts';
import type { UpdateBlock } from '../private-update/enrollment.ts';

/** Whether the person pressed, quit the app, or had left it alone. */
export type StayBy = 'press' | 'quit' | 'idle';

const BLOCKED: Record<UpdateBlock, Stay> = {
  chooser: 'question',
  computer: 'computer',
  engine: 'writing',
  draft: 'draft',
};
/** Enough for weeks, as only a change is written down. */
const LINES = 200;

export type { Stay } from '../../shared/update-stays.ts';

export function createStays(now = () => new Date()) {
  let file: string | null = null;
  let by: StayBy | null = null;
  let last: Stay | null = null;
  let told = '';

  const write = (line: string) => {
    if (!file || line === told) return;
    told = line;
    try {
      let lines: string[] = [];
      try {
        lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      } catch {
        // The first line makes the file.
      }
      lines.push(`${now().toISOString()} ${line}`);
      writeFileSync(file, `${lines.slice(-LINES).join('\n')}\n`, {
        mode: 0o600,
      });
    } catch {
      console.warn('[updates] The reason could not be written down');
    }
  };
  /** The first cause counts: whoever asked for it only knows that it said no. */
  const because = (why: Stay): false => {
    if (by) last ??= why;
    return false;
  };

  return {
    /** From here on the causes are written to this file. */
    keep(path: string) {
      file = path;
    },
    begin(who: StayBy) {
      by = who;
      last = null;
    },
    because,
    blocked: (block: false | UpdateBlock) =>
      block === false || because(BLOCKED[block]),
    end(isGoing: boolean) {
      if (!by) return;
      if (!isGoing) because('other');
      // Waiting for the person to stop working is no refusal.
      if (isGoing) write(`${by} restarts`);
      else if (last !== 'used') write(`${by} ${last}`);
      by = null;
    },
    forget() {
      last = null;
    },
    get last() {
      return last;
    },
  };
}

export const stays = createStays();
