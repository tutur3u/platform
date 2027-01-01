import { statSync } from 'node:fs';
import { win32 } from 'node:path';

/** A Windows path that names its drive and starts at its root, such as C:\Tools. */
export const isDrivePath = (path: string) => /^[A-Za-z]:\\/.test(path) && !/[\0"]/.test(path);

/** A variable of the environment by its name in any letter case, as Windows treats them. */
function variable(env: NodeJS.ProcessEnv, name: string) {
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((one) => one.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key];
}

/** Without a trailing backslash, except for a drive's root. */
const folder = (path: string) => {
  const clean = win32.normalize(path);
  return clean.length > 3 ? clean.replace(/\\+$/, '') : clean;
};

/** Windows' own folder. Only a full path with its drive counts; anything else means the usual place. */
export function windowsFolder(env: NodeJS.ProcessEnv = process.env) {
  const given = variable(env, 'SystemRoot');
  return given && isDrivePath(given) ? folder(given) : 'C:\\Windows';
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export type ProgramSearch = {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  cwd?: string;
  exists?: (path: string) => boolean;
};

/**
 * The full path of a program that the person installed, or null. On Windows only folders named in full in
 * PATH count, never the current folder, and only the program itself with `.exe`. Elsewhere as before.
 */
export function installedProgram(name: string, { env = process.env, platform = process.platform, cwd, exists = isFile }: ProgramSearch = {}): string | null {
  if (platform !== 'win32') return Bun.which(name) ?? null;
  if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) return null;
  const file = name.toLowerCase().endsWith('.exe') ? name : `${name}.exe`;
  const here = cwd ?? process.cwd();
  const current = isDrivePath(here) ? folder(here).toLowerCase() : null;
  for (const entry of (variable(env, 'PATH') ?? '').split(';')) {
    const place = entry.trim().replace(/^"(.*)"$/, '$1').trim();
    if (!isDrivePath(place)) continue;
    const found = folder(place);
    if (found.toLowerCase() === current) continue;
    const path = win32.join(found, file);
    if (exists(path)) return path;
  }
  return null;
}
