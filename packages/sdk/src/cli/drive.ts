import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { createWorkspaceStorageUploadUrl } from '@tuturuuu/internal-api/storage';
import type { TuturuuuUserClient } from '../platform';
import { getClient } from './account-group';
import { readCommandConfig } from './command-config';
import {
  driveRequestError,
  finalizeDriveUpload,
  issueCliDriveSession,
  listDriveDirectory,
  statDriveObject,
} from './drive-client';
import { formatHelp } from './help-format';
import { render } from './render';
import { escapeTerminalText } from './select';

// Matches WORKSPACE_STORAGE_MAX_UPLOAD_BYTES in @tuturuuu/storage-core.
const DRIVE_MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 64 * 1024;
const SORT_BY_VALUES = new Set(['name', 'created_at', 'updated_at', 'size']);
const SORT_ORDER_VALUES = new Set(['asc', 'desc']);

const uploadUsage =
  'upload <file> --workspace <id> [--path <folder>] [--name <name>] [--json]';
const listUsage =
  'list --workspace <id> [--path <folder>] [--search <query>] [--limit <n>] [--offset <n>] [--sort-by name|created_at|updated_at|size] [--sort-order asc|desc] [--json]';
const statUsage = 'stat <path> --workspace <id> [--json]';

function parseDriveArgs(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      workspace: { type: 'string' },
      path: { type: 'string' },
      name: { type: 'string' },
      search: { type: 'string' },
      limit: { type: 'string' },
      offset: { type: 'string' },
      'sort-by': { type: 'string' },
      'sort-order': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      'no-update-check': { type: 'boolean' },
    },
  });
}

function createHashedFileStream(source: FileHandle, expectedSize: number) {
  const hash = createHash('sha256');
  let offset = 0;
  let digest: string | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= expectedSize) {
        const probe = new Uint8Array(1);
        const { bytesRead } = await source.read(probe, 0, 1, offset);
        if (bytesRead > 0) {
          controller.error(new Error('The local file changed during upload.'));
          return;
        }
        digest = hash.digest('hex');
        controller.close();
        return;
      }

      const toRead = Math.min(STREAM_CHUNK_BYTES, expectedSize - offset);
      const buffer = new Uint8Array(toRead);
      const { bytesRead } = await source.read(buffer, 0, toRead, offset);
      if (bytesRead <= 0) {
        controller.error(new Error('The local file changed during upload.'));
        return;
      }

      const chunk =
        bytesRead === toRead ? buffer : buffer.subarray(0, bytesRead);
      hash.update(chunk);
      offset += bytesRead;
      controller.enqueue(chunk);
    },
  });

  return {
    getSha256() {
      if (!digest) {
        throw new Error('Upload stream did not finish hashing.');
      }
      return digest;
    },
    stream,
  };
}

function parseOptionalInt(raw: string | undefined, flag: string, min: number) {
  if (raw === undefined) return undefined;
  if (!/^\d+$/u.test(raw)) {
    throw new Error(`${flag} must be an integer >= ${min}.`);
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < min) {
    throw new Error(`${flag} must be an integer >= ${min}.`);
  }
  return value;
}

async function uploadDriveFile(
  client: TuturuuuUserClient,
  workspaceId: string,
  file: string,
  options: { path?: string; name?: string }
) {
  const filename = options.name ?? basename(file);
  const source = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await source.stat();
    const { size } = stat;
    if (!stat.isFile()) throw new Error('Choose a regular file to upload.');
    if (size <= 0) throw new Error('File is empty.');
    if (size > DRIVE_MAX_UPLOAD_BYTES) {
      throw new Error('File size exceeds 100 MB limit.');
    }

    const { driveApi, workspaceId: scopedWsId } = await issueCliDriveSession(
      client,
      workspaceId,
      ['upload']
    );

    const upload = await createWorkspaceStorageUploadUrl(
      scopedWsId,
      filename,
      { path: options.path, size, contentType: 'application/octet-stream' },
      driveApi
    ).catch((error) => {
      throw driveRequestError('Drive declined the upload URL', error);
    });

    if (!upload.uploadId) {
      throw new Error('Drive did not issue an upload intent.');
    }

    const { getSha256, stream } = createHashedFileStream(source, size);
    const headers = new Headers(upload.headers);
    if (upload.contentType && !headers.has('Content-Type')) {
      headers.set('Content-Type', upload.contentType);
    }
    if (!headers.has('Content-Length')) {
      headers.set('Content-Length', String(size));
    }
    if (upload.token) headers.set('Authorization', `Bearer ${upload.token}`);

    const putInit: RequestInit & { duplex: 'half' } = {
      body: stream,
      duplex: 'half',
      headers,
      method: 'PUT',
      redirect: 'error',
    };
    const response = await fetch(upload.signedUrl, putInit).catch((error) => {
      if (
        error instanceof Error &&
        error.message === 'The local file changed during upload.'
      ) {
        throw error;
      }
      throw new Error('Could not reach the Drive storage provider.');
    });
    if (!response.ok) {
      throw new Error(
        `Drive storage rejected the upload (HTTP ${response.status}).`
      );
    }

    const sha256 = getSha256();
    // Mint a fresh short-lived Drive session right before finalization so a
    // slow large-file PUT cannot fail because the initial 5-minute token expired.
    let finalizeApi: Awaited<
      ReturnType<typeof issueCliDriveSession>
    >['driveApi'];
    let finalizeWsId: string;
    try {
      ({ driveApi: finalizeApi, workspaceId: finalizeWsId } =
        await issueCliDriveSession(client, scopedWsId, ['upload']));
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : 'Drive declined the CLI session.';
      throw new Error(
        `File stored at ${JSON.stringify(upload.path)}. ${reason}`
      );
    }

    const finalized = await finalizeDriveUpload(finalizeApi, finalizeWsId, {
      path: upload.path,
      sha256,
      uploadId: upload.uploadId,
    }).catch((error) => {
      throw driveRequestError(
        `File stored at ${JSON.stringify(upload.path)}. Drive finalization failed`,
        error
      );
    });

    if (
      finalized.object?.size !== undefined &&
      finalized.object.size !== size
    ) {
      throw new Error(
        `Drive reported size mismatch (${finalized.object.size} != ${size}).`
      );
    }

    return { path: upload.path, size, sha256 };
  } finally {
    await source.close();
  }
}

function writeDriveHelp(action?: string) {
  if (action === 'upload') {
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

  if (action === 'list') {
    process.stdout.write(
      formatHelp(
        {
          usage: `ttr drive ${listUsage}`,
          description: 'List files and folders in a workspace Drive.',
          options: [
            '--workspace <id>    workspace ID, internal, or personal',
            '--path <folder>     folder to list (defaults to Drive root)',
            '--search <query>    filter names in the current folder',
            '--limit <n>         maximum entries to return',
            '--offset <n>        pagination offset',
            '--sort-by <field>   name, created_at, updated_at, or size',
            '--sort-order <dir>  asc or desc',
            '--json              print JSON output',
          ],
        },
        'Tuturuuu Drive'
      ) + '\n'
    );
    return;
  }

  if (action === 'stat') {
    process.stdout.write(
      formatHelp(
        {
          usage: `ttr drive ${statUsage}`,
          description: 'Inspect metadata for a single file in workspace Drive.',
          options: [
            '--workspace <id>  workspace ID, internal, or personal',
            '--path <path>     file path (alternative to positional <path>)',
            '--json            print JSON output',
          ],
        },
        'Tuturuuu Drive'
      ) + '\n'
    );
    return;
  }

  process.stdout.write(
    formatHelp(
      {
        usage: 'ttr drive <upload|list|stat> --workspace <id> [options]',
        description:
          'Upload files and inspect read-only metadata in Tuturuuu Drive.',
        options: [
          `upload: ${uploadUsage}`,
          `list:   ${listUsage}`,
          `stat:   ${statUsage}`,
        ],
      },
      'Tuturuuu Drive'
    ) + '\n'
  );
}

export async function runDriveCli(argv: string[]) {
  const { values, positionals } = parseDriveArgs(argv);
  const [action, target, ...extra] = positionals;
  if (!argv.length || values.help || action === 'help') {
    writeDriveHelp(action === 'help' ? target : action);
    return;
  }

  const workspace = values.workspace?.trim();
  if (action === 'upload') {
    if (!target || extra.length || !workspace) {
      throw new Error(`Usage: ttr drive ${uploadUsage}`);
    }
    if (values.name !== undefined && !values.name.trim()) {
      throw new Error('--name requires a filename.');
    }

    const config = await readCommandConfig(values);
    const result = await uploadDriveFile(
      getClient(config),
      workspace,
      target,
      values
    );
    if (values.json) return render(result, { json: true });
    process.stdout.write(
      `${escapeTerminalText(result.path)}\n${result.size} bytes\nSHA-256 ${result.sha256}\n`
    );
    return;
  }

  if (action === 'list') {
    if (target || extra.length || !workspace) {
      throw new Error(`Usage: ttr drive ${listUsage}`);
    }
    const limit = parseOptionalInt(values.limit, '--limit', 1);
    const offset = parseOptionalInt(values.offset, '--offset', 0);
    const sortBy = values['sort-by'];
    if (sortBy !== undefined && !SORT_BY_VALUES.has(sortBy)) {
      throw new Error(
        '--sort-by must be one of: name, created_at, updated_at, size.'
      );
    }
    const sortOrder = values['sort-order'];
    if (sortOrder !== undefined && !SORT_ORDER_VALUES.has(sortOrder)) {
      throw new Error('--sort-order must be asc or desc.');
    }

    const config = await readCommandConfig(values);
    const { driveApi, workspaceId } = await issueCliDriveSession(
      getClient(config),
      workspace,
      ['list']
    );
    const listed = await listDriveDirectory(driveApi, workspaceId, {
      limit,
      offset,
      path: values.path,
      search: values.search,
      sortBy: sortBy as
        | 'name'
        | 'created_at'
        | 'updated_at'
        | 'size'
        | undefined,
      sortOrder: sortOrder as 'asc' | 'desc' | undefined,
    });
    const output = {
      data: listed.data,
      pagination: listed.pagination,
      path: values.path ?? '',
    };
    if (values.json) return render(output, { json: true });
    if (!listed.data.length) {
      process.stdout.write('(empty)\n');
      return;
    }
    for (const item of listed.data) {
      const size =
        typeof item.metadata?.size === 'number'
          ? `${item.metadata.size} B`
          : 'dir';
      process.stdout.write(`${size}\t${escapeTerminalText(item.name ?? '')}\n`);
    }
    return;
  }

  if (action === 'stat') {
    const objectPath = target ?? values.path;
    if (
      !objectPath?.trim() ||
      (target && values.path !== undefined) ||
      extra.length ||
      !workspace
    ) {
      throw new Error(`Usage: ttr drive ${statUsage}`);
    }

    const config = await readCommandConfig(values);
    const { driveApi, workspaceId } = await issueCliDriveSession(
      getClient(config),
      workspace,
      ['stat']
    );
    const metadata = await statDriveObject(driveApi, workspaceId, objectPath);
    if (values.json) return render(metadata, { json: true });
    process.stdout.write(
      [
        `Path: ${escapeTerminalText(metadata.path)}`,
        `Size: ${metadata.size} bytes`,
        `Content-Type: ${escapeTerminalText(metadata.contentType ?? 'unknown')}`,
        `Updated: ${escapeTerminalText(metadata.updatedAt ?? 'unknown')}`,
        `Provider: ${escapeTerminalText(metadata.provider)}`,
      ].join('\n') + '\n'
    );
    return;
  }

  throw new Error(
    'Usage: ttr drive <upload|list|stat> --workspace <id> [options]'
  );
}
