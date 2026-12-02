import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { readVerifiedFile } from './cli-versions-manifest';

export const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/u;

const stateVersion = z.string().regex(VERSION).optional();
const stateSchema = z.object({
  current: stateVersion,
  previous: stateVersion,
  activatedAt: z.string().datetime().optional(),
});
type CliState = z.infer<typeof stateSchema>;

export async function readCliState(store: string): Promise<CliState> {
  const path = join(store, 'state.json');
  let bytes: Buffer;
  try {
    bytes = await readVerifiedFile(path);
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    )
      return {};
    throw new Error(`Cannot read CLI activation state at ${path}.`, {
      cause: error,
    });
  }
  try {
    return stateSchema.parse(JSON.parse(bytes.toString('utf8')));
  } catch (error) {
    throw new Error(
      `CLI activation state is invalid at ${path}; inspect or restore state.json before retrying.`,
      { cause: error }
    );
  }
}

export async function writeCliState(store: string, state: CliState) {
  const validated = stateSchema.parse(state);
  const temporary = join(store, `.state-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(`${JSON.stringify(validated, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, join(store, 'state.json'));
    if (process.platform !== 'win32') {
      const directory = await open(
        store,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
      );
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    }
  } finally {
    await rm(temporary, { force: true });
  }
}
