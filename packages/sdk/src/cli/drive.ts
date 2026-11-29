import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import {
  createWorkspaceStorageUploadUrl,
  finalizeWorkspaceStorageUpload,
} from '@tuturuuu/internal-api/storage';
import type { TuturuuuUserClient } from '../platform';
import { getClient } from './account-group';
import { readCommandConfig } from './command-config';
import { formatHelp } from './help-format';
import { render } from './render';
import { escapeTerminalText } from './select';

const uploadUsage =
  'upload --workspace <id> [--path <folder>] [--name <name>] <file> [--json]';

function parseDriveArgs(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      workspace: { type: 'string' },
      path: { type: 'string' },
      name: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      'no-update-check': { type: 'boolean' },
    },
  });
}

function uploadError(stage: string, error: unknown) {
  // Upstream errors can contain signed URLs or provider credentials.
  const status =
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number'
      ? ` (HTTP ${error.status})`
      : '';
  return new Error(`${stage}${status}.`);
}

async function uploadDriveFile(
  client: TuturuuuUserClient,
  workspaceId: string,
  file: string,
  options: { path?: string; name?: string }
) {
  const filename = options.name ?? basename(file);
  const api = client.getClientOptions();
  const source = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await source.stat();
    const { size } = stat;
    if (!stat.isFile()) throw new Error('Choose a regular file to upload.');

    const upload = await createWorkspaceStorageUploadUrl(
      workspaceId,
      filename,
      { path: options.path, size, contentType: 'application/octet-stream' },
      api
    ).catch((error) => {
      throw uploadError('Drive declined the upload URL', error);
    });

    if (!upload.uploadId)
      throw new Error('Drive did not issue an upload intent.');

    const bytes = new Uint8Array(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await source.read(
        bytes,
        offset,
        size - offset,
        offset
      );
      if (!bytesRead) throw new Error('The local file changed during upload.');
      offset += bytesRead;
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const headers = new Headers(upload.headers);
    if (upload.contentType && !headers.has('Content-Type')) {
      headers.set('Content-Type', upload.contentType);
    }
    if (upload.token) headers.set('Authorization', `Bearer ${upload.token}`);

    const response = await fetch(upload.signedUrl, {
      method: 'PUT',
      redirect: 'error',
      headers,
      body: bytes,
    }).catch(() => {
      throw new Error('Could not reach the Drive storage provider.');
    });
    if (!response.ok) {
      throw new Error(
        `Drive storage rejected the upload (HTTP ${response.status}).`
      );
    }

    await finalizeWorkspaceStorageUpload(
      workspaceId,
      {
        path: upload.path,
        uploadId: upload.uploadId,
      },
      api
    ).catch((error) => {
      throw uploadError(
        `File stored at ${JSON.stringify(upload.path)}. Drive finalization failed`,
        error
      );
    });

    return { path: upload.path, size, sha256 };
  } finally {
    await source.close();
  }
}

export async function runDriveCli(argv: string[]) {
  const { values, positionals } = parseDriveArgs(argv);
  const [action, file, ...extra] = positionals;
  if (!argv.length || values.help || action === 'help') {
    process.stdout.write(
      formatHelp(
        {
          usage: `ttr drive ${uploadUsage}`,
          description: 'Upload a local file to a workspace Drive.',
          options: [
            '--workspace <id>  destination workspace ID, internal, or personal',
            '--path <folder>   destination folder (defaults to the Drive root)',
            '--name <name>     destination filename (defaults to the local basename)',
            '--json            print path, size in bytes, and SHA-256 as JSON',
          ],
        },
        'Tuturuuu Drive'
      ) + '\n'
    );
    return;
  }

  if (
    action !== 'upload' ||
    !file ||
    extra.length ||
    !values.workspace?.trim()
  ) {
    throw new Error(`Usage: ttr drive ${uploadUsage}`);
  }
  if (values.name !== undefined && !values.name.trim()) {
    throw new Error('--name requires a filename.');
  }

  const config = await readCommandConfig(values);
  const result = await uploadDriveFile(
    getClient(config),
    values.workspace,
    file,
    values
  );
  if (values.json) return render(result, { json: true });
  process.stdout.write(
    `${escapeTerminalText(result.path)}\n${result.size} bytes\nSHA-256 ${result.sha256}\n`
  );
}
