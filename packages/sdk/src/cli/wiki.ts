import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { WikiImportResponse } from '@tuturuuu/internal-api/wiki';
import { workspaceWiki } from '@tuturuuu/internal-api/wiki';
import { isManagedPublicWikiSlug } from '@tuturuuu/wiki-core/source/public-import';
import {
  wikiPagePutSchema,
  wikiRevisionNumberSchema,
  wikiSourcePathSchema,
  wikiSourceSpaceSlugSchema,
  wikiSpaceCreateSchema,
} from '@tuturuuu/wiki-core/source/schemas';
import type { TuturuuuUserClient } from '../platform';
import { getClient } from './account-group';
import { type FlagValue, getFlag, parseArgs } from './args';
import { readCommandConfig } from './command-config';
import {
  parseWikiEditingCommand,
  runWikiEditingCommand,
  wikiEditingCommands,
  wikiEditingFlags,
} from './wiki-editing';
import { formatHelp } from './help-format';
import { render } from './render';
import {
  parseWikiAccessCommand,
  runWikiAccessCommand,
  type WikiAccessCommand,
  wikiAccessCommands,
  wikiAccessFlags,
} from './wiki-access';
import {
  chunkWikiImport,
  downloadWikiExport,
  planWikiDirectoryImport,
  readWikiMarkdown,
} from './wiki-files';
import { isRootWorkspaceTarget } from './workspace-identity';

export const wikiCommands = [
  'spaces',
  'pages <space>',
  'get <space> <path> [--md]',
  'put <space> <path> --file <md> [--title <title>] [--create-parents] [--message <message>] [--base-revision <n>] [--overwrite] [--unarchive]',
  'create-space <slug> --title <title> [--visibility workspace|restricted|authenticated|public]',
  'import <space> <dir> [--apply] [--message <message>] [--overwrite] [--unarchive]',
  'export <space> <out-dir>',
  ...wikiAccessCommands,
];

function stringFlag(flags: Record<string, FlagValue>, name: string) {
  const value = getFlag(flags, name);
  if (Object.hasOwn(flags, name) && !value?.trim())
    throw new Error(`--${name} requires a value`);
  return value;
}

function switchFlag(flags: Record<string, FlagValue>, name: string) {
  if (!Object.hasOwn(flags, name)) return false;
  if (flags[name] === true) return true;
  throw new Error(`--${name} does not take a value`);
}

function writeProtection(flags: Record<string, FlagValue>) {
  return {
    overwrite: switchFlag(flags, 'overwrite'),
    unarchive: switchFlag(flags, 'unarchive'),
  };
}

async function requestProtectedWrite<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (
      error instanceof InternalApiError &&
      error.status === 400 &&
      /unrecognized keys?.*(?:protection|base_revision)/i.test(error.message)
    ) {
      throw new Error(
        'The server must support protected Wiki writes. Upgrade the server and retry.'
      );
    }
    throw error;
  }
}

export function parseWikiCommand(
  positionals: readonly string[],
  flags: Record<string, FlagValue>
) {
  const editing = parseWikiEditingCommand(positionals, flags);
  if (editing) return editing;
  const [action, space, target, ...extra] = positionals;
  const usage = wikiCommands.find((entry) => entry.split(' ')[0] === action);
  if (!usage) throw new Error('Choose a Wiki command. Run `ttr wiki --help`.');
  const takesTarget =
    action === 'get' ||
    action === 'put' ||
    action === 'import' ||
    action === 'export';
  if (
    extra.length ||
    (action === 'spaces' ? Boolean(space) : !space) ||
    Boolean(target) !== takesTarget
  ) {
    throw new Error(`Usage: ttr wiki ${usage}`);
  }
  const slug =
    action === 'spaces' ? '' : wikiSourceSpaceSlugSchema.parse(space);
  switch (action) {
    case 'spaces':
      return { action } as const;
    case 'pages':
      return { action, slug } as const;
    case 'get':
      return {
        action,
        slug,
        path: wikiSourcePathSchema.parse(target),
        markdown: switchFlag(flags, 'md'),
      } as const;
    case 'put': {
      const file = stringFlag(flags, 'file');
      if (!file) throw new Error(`Usage: ttr wiki ${usage}`);
      const base = stringFlag(flags, 'base-revision');
      const baseRevision =
        base === undefined
          ? undefined
          : wikiRevisionNumberSchema.safeParse(
              /^\d+$/.test(base) ? Number(base) : NaN
            );
      if (baseRevision && !baseRevision.success)
        throw new Error('--base-revision requires a positive revision number');
      return {
        action,
        slug,
        path: wikiSourcePathSchema.parse(target),
        file,
        ...(baseRevision?.success && { baseRevision: baseRevision.data }),
        protection: writeProtection(flags),
        title: stringFlag(flags, 'title'),
        createParents: switchFlag(flags, 'create-parents'),
        message: stringFlag(flags, 'message'),
      } as const;
    }
    case 'create-space':
      return {
        action,
        input: wikiSpaceCreateSchema.parse({
          slug,
          title: stringFlag(flags, 'title'),
          visibility: stringFlag(flags, 'visibility'),
        }),
      } as const;
    case 'import':
      return {
        action,
        slug,
        directory: target!,
        apply: switchFlag(flags, 'apply'),
        protection: writeProtection(flags),
        message: stringFlag(flags, 'message'),
      } as const;
    case 'export':
      return { action, slug, directory: target! } as const;
    default:
      throw new Error('Unknown Wiki command');
  }
}

export async function runWikiCommand({
  client,
  workspaceId,
  command,
  json,
}: {
  client: TuturuuuUserClient;
  workspaceId: string;
  command: ReturnType<typeof parseWikiCommand> | WikiAccessCommand;
  json: boolean;
}) {
  const options = client.getClientOptions();
  const wiki = workspaceWiki(workspaceId, options);

  switch (command.action) {
    case 'spaces':
      return render(await wiki.listSpaces(), { json });
    case 'pages':
      return render(await wiki.listPages(command.slug), { json });
    case 'get':
      if (command.markdown) {
        process.stdout.write(
          await wiki.getMarkdown(command.slug, command.path)
        );
        return;
      }
      return render(await wiki.getPage(command.slug, command.path), { json });
    case 'put': {
      const file = await readWikiMarkdown(command.file);
      const payload = wikiPagePutSchema.parse({
        path: command.path,
        title: command.title ?? file.title,
        body: file.body,
        icon: file.icon,
        position: file.position,
        create_parents: command.createParents,
        base_revision:
          command.baseRevision ??
          (file.path === command.path ? file.revision : undefined),
        base_page_id:
          command.baseRevision === undefined && file.path === command.path
            ? file.page_id
            : undefined,
        protection: command.protection,
        message: command.message,
      });
      const result = await requestProtectedWrite(
        wiki.putPage(command.slug, payload)
      );
      render(result, { json });
      if (result.status === 'parent_missing' || result.status === 'conflict')
        process.exitCode = 1;
      return;
    }
    case 'search':
    case 'history':
    case 'revision':
    case 'restore':
    case 'move':
    case 'archive':
      return runWikiEditingCommand(wiki, command, json);
    case 'create-space':
      return render(await wiki.createSpace(command.input), { json });
    case 'import': {
      const input = await planWikiDirectoryImport(command.directory, {
        ...command,
        requireApprovedManifest:
          isRootWorkspaceTarget(workspaceId) &&
          isManagedPublicWikiSlug(command.slug),
      });
      const plan: WikiImportResponse = {
        dry_run: input.dry_run !== false,
        pages: [],
      };
      const movedPathPrefixes = new Set<string>();
      for (const chunk of chunkWikiImport(input)) {
        const prefixes = [...movedPathPrefixes];
        const pages = prefixes.length
          ? chunk.pages.map((page) =>
              page.create_parents &&
              prefixes.some((prefix) => page.path.startsWith(prefix))
                ? { ...page, create_parents: false }
                : page
            )
          : chunk.pages;
        const result = await requestProtectedWrite(
          wiki.importPages(command.slug, { ...chunk, pages })
        );
        for (const page of result.pages) {
          if (
            page.status === 'conflict' &&
            page.reason === 'page_mismatch' &&
            page.page_id === null
          ) {
            movedPathPrefixes.add(`${page.path}/`);
          }
        }
        plan.pages.push(...result.pages);
      }
      if (
        !plan.dry_run &&
        plan.pages.some(
          ({ status }) => status === 'conflict' || status === 'parent_missing'
        )
      ) {
        process.exitCode = 1;
      }
      if (json) return render(plan, { json });
      process.stdout.write(`${plan.dry_run ? 'Dry run' : 'Import'}\n`);
      for (const page of plan.pages)
        process.stdout.write(
          `${page.status}\t${page.path}${page.reason ? `\t${page.reason}` : ''}\n`
        );
      return;
    }
    case 'export': {
      const files = await downloadWikiExport(command.directory, (cursor) =>
        wiki.exportPages(command.slug, cursor)
      );
      return render({ directory: command.directory, files }, { json });
    }
    default:
      return runWikiAccessCommand(wiki, command, {
        baseUrl: options.baseUrl ?? 'https://tuturuuu.com',
        json,
      });
  }
}

const wikiFlags = new Set([
  'apply',
  'base-revision',
  'create-parents',
  'file',
  'format',
  'help',
  'json',
  'md',
  ...wikiEditingFlags,
  'message',
  'no-update-check',
  'output',
  'overwrite',
  'title',
  'unarchive',
  'visibility',
  'workspace',
  'ws',
  ...wikiAccessFlags,
]);

export async function runWikiCli(argv: string[]) {
  const { flags, positionals } = parseArgs(argv, wikiFlags);
  if (
    !argv.length ||
    flags.help === true ||
    positionals[0] === 'help' ||
    positionals.includes('-h')
  ) {
    process.stdout.write(
      formatHelp(
        {
          usage: 'ttr wiki <command> [options]',
          description:
            'Wiki import previews its changes until you pass --apply.',
          commands: [...wikiCommands, ...wikiEditingCommands],
          options: [
            '--workspace <id>  override the selected workspace',
            '--json            print machine-readable JSON',
          ],
        },
        'Tuturuuu Wiki'
      ) + '\n'
    );
    return;
  }
  const command =
    parseWikiAccessCommand(positionals, flags) ??
    parseWikiCommand(positionals, flags);
  const config = await readCommandConfig(flags);
  const workspaceId =
    stringFlag(flags, 'workspace') ??
    stringFlag(flags, 'ws') ??
    config.currentWorkspaceId ??
    'personal';
  return runWikiCommand({
    client: getClient(config),
    workspaceId,
    command,
    json: flags.json === true,
  });
}
