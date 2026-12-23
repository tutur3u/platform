import { lstatSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** A data folder of another Lumen on this computer. */
export interface OtherData {
  path: string;
  changedAt: number;
}

export interface Computer {
  home: string;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
}

const here = (): Computer => ({ home: homedir(), platform: process.platform, env: process.env });

/** Folders in which each installed Lumen has a folder of its own. */
function shelves({ home, platform, env }: Computer) {
  if (platform === 'darwin') return [join(home, 'Library', 'Application Support')];
  if (platform === 'win32') return [env.APPDATA || join(home, 'AppData', 'Roaming'), env.LOCALAPPDATA || join(home, 'AppData', 'Local')];
  return [env.XDG_CONFIG_HOME || join(home, '.config'), env.XDG_DATA_HOME || join(home, '.local', 'share')];
}

/** What is at `path` itself, never what a link there points to. */
function at(path: string) {
  try {
    return lstatSync(path, { bigint: true });
  } catch {
    return undefined;
  }
}

const folder = (path: string) => at(path)?.isDirectory() === true;

function names(path: string) {
  try {
    return readdirSync(path).filter((name) => name.startsWith('Lumen'));
  } catch {
    return [];
  }
}

/** Finds the data of other Lumens by name alone. No file in there is opened, and links are not followed. */
export function findOtherData(own: string, computer = here()): OtherData[] {
  const mine = at(own);
  const homes = [join(computer.home, '.lumen')];
  for (const shelf of new Set(shelves(computer))) {
    for (const name of names(shelf)) if (folder(join(shelf, name))) homes.push(join(shelf, name, 'data'));
  }
  return homes.flatMap((path) => {
    const info = at(path);
    if (!info?.isDirectory() || (info.dev === mine?.dev && info.ino === mine?.ino)) return [];
    const database = at(join(path, 'lumen.db'));
    if (!database?.isFile() || database.size === 0n) return [];
    const recent = at(join(path, 'lumen.db-wal'));
    const changed = recent?.isFile() && recent.mtimeMs > database.mtimeMs ? recent.mtimeMs : database.mtimeMs;
    return [{ path, changedAt: Number(changed) }];
  }).sort((a, b) => b.changedAt - a.changedAt);
}
