import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { GuardError } from './guard';
import {
  privateDirectory,
  readPrivateFile,
  writePrivateFile,
} from './private-files';

interface WindowIntent {
  fingerprint: string;
  body: string;
}

export function windowIntentFile(
  home: string,
  origin: string,
  requestId: string
) {
  const namespace = createHash('sha256').update(origin).digest('hex');
  const directory = join(home, 'window-intents', namespace);
  return { home, directory, filename: join(directory, `${requestId}.json`) };
}

export async function readWindowIntent(
  file: ReturnType<typeof windowIntentFile>,
  fingerprint: string
) {
  if (!(await privateDirectory(file.home, file.directory))) return;
  const text = await readPrivateFile(
    file.filename,
    'EduFest voting-window intent'
  );
  if (text === undefined) return;
  let intent: WindowIntent;
  try {
    intent = JSON.parse(text) as WindowIntent;
  } catch {
    throw new GuardError(
      'The saved EduFest voting-window request is unreadable.'
    );
  }
  if (typeof intent?.body !== 'string' || intent.fingerprint !== fingerprint)
    throw new GuardError(
      'This request ID is bound to different voting-window arguments. Use a new ID for a different change.'
    );
  return intent.body;
}

export async function recordWindowIntent(
  file: ReturnType<typeof windowIntentFile>,
  fingerprint: string,
  body: string
) {
  await privateDirectory(file.home, file.directory, true);
  try {
    await writePrivateFile(
      file.filename,
      JSON.stringify({ fingerprint, body }),
      'insert'
    );
    return body;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = await readWindowIntent(file, fingerprint);
    if (existing === undefined) throw error;
    return existing;
  }
}
