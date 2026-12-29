import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dialog, type MessageBoxOptions } from 'electron';
import { CHANNEL, type Channel } from '../shared/news/entries.ts';
import { whileOpen } from './lock/state.ts';
import type { Strings } from './strings.ts';

async function exists(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Before either the planner or the engine is allowed to open a store. */
export async function mayStart(
  root: string,
  text: Strings,
  channel: Channel = CHANNEL,
  ask?: (options: MessageBoxOptions) => Promise<{ response: number }>
): Promise<boolean> {
  if (channel !== 'stable') return true;
  const marker = join(root, 'read-1.1');
  const file = await exists(marker);
  if (file)
    return (
      file.isFile() &&
      file.size === 3 &&
      (await readFile(marker, 'utf8')) === 'ok\n'
    );
  if (
    (await exists(join(root, 'This Mac'))) ||
    (await exists(join(root, 'Lumen')))
  ) {
    const answer = await whileOpen(
      async (signal) => {
        const options: MessageBoxOptions = {
          signal,
          type: 'info',
          message: text.olderTitle,
          detail: text.olderDetail,
          buttons: [text.olderQuit, text.olderGoOn],
          defaultId: 0,
          cancelId: 0,
        };
        return ask ? ask(options) : dialog.showMessageBox(options);
      },
      { response: 0 }
    );
    if (answer.response !== 1) return false;
  }
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeFile(marker, 'ok\n', { flag: 'wx', mode: 0o600 });
  return true;
}
