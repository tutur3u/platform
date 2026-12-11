import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { workspaceWiki } from '@tuturuuu/internal-api/wiki';
import {
  wikiPageRestoreSchema,
  wikiSearchParamsSchema,
  wikiSourcePathSchema,
  wikiSourceSpaceSlugSchema,
} from '@tuturuuu/wiki-core/source/schemas';
import { type FlagValue, getFlag } from './args';
import { render } from './render';

const editingUsage = {
  search: 'search <query> [--space <slug>] [--limit <n>]',
  history: 'history <space> <path>',
  revision: 'revision <space> <path> <n> [--md]',
  restore: 'restore <space> <path> <n> --yes',
  move: 'move <space> <path> <new-path> --yes',
  archive: 'archive <space> <path> [--yes]',
};

export const wikiEditingCommands = Object.values(editingUsage);
export const wikiEditingFlags = ['limit', 'space', 'yes'];

function switchFlag(flags: Record<string, FlagValue>, name: string) {
  if (!Object.hasOwn(flags, name)) return false;
  if (flags[name] === true) return true;
  throw new Error(`--${name} does not take a value`);
}

function usage(action: keyof typeof editingUsage): never {
  throw new Error(`Usage: ttr wiki ${editingUsage[action]}`);
}

export function parseWikiEditingCommand(
  positionals: readonly string[],
  flags: Record<string, FlagValue>
) {
  const [action, first, second, third, ...extra] = positionals;
  if (action === 'search') {
    if (
      !first ||
      second ||
      third ||
      extra.length ||
      (Object.hasOwn(flags, 'space') && !getFlag(flags, 'space')) ||
      (Object.hasOwn(flags, 'limit') && !getFlag(flags, 'limit'))
    )
      usage(action);
    return {
      action,
      query: wikiSearchParamsSchema.parse({
        q: first,
        space: getFlag(flags, 'space'),
        limit: getFlag(flags, 'limit'),
      }),
    } as const;
  }

  if (
    action !== 'history' &&
    action !== 'revision' &&
    action !== 'restore' &&
    action !== 'move' &&
    action !== 'archive'
  )
    return;
  const takesThird =
    action === 'revision' || action === 'restore' || action === 'move';
  if (!first || !second || Boolean(third) !== takesThird || extra.length)
    usage(action);
  const slug = wikiSourceSpaceSlugSchema.parse(first);
  const path = wikiSourcePathSchema.parse(second);
  const yes = switchFlag(flags, 'yes');

  if (action === 'move') {
    if (!yes) usage(action);
    return {
      action,
      slug,
      path,
      toPath: wikiSourcePathSchema.parse(third),
    } as const;
  }
  if (action === 'revision' || action === 'restore') {
    const revision = wikiPageRestoreSchema.shape.revision.safeParse(
      third && /^\d+$/.test(third) ? Number(third) : NaN
    );
    if (!revision.success || (action === 'restore' && !yes)) usage(action);
    if (action === 'restore')
      return { action, slug, path, revision: revision.data } as const;
    return {
      action,
      slug,
      path,
      revision: revision.data,
      markdown: switchFlag(flags, 'md'),
    } as const;
  }
  return { action, slug, path, yes } as const;
}

type WikiEditingCommand = NonNullable<
  ReturnType<typeof parseWikiEditingCommand>
>;
type Editor = ReturnType<typeof workspaceWiki>;

async function targetVersion(wiki: Editor, slug: string, path: string) {
  const current = await wiki.getPage(slug, path);
  if (current.path !== path) {
    throw new Error(
      'The Wiki page moved. Run the command with its current path.'
    );
  }
  if (!current.id) throw new Error('Could not read the Wiki page identity.');
  return { expected_page_id: current.id, base_revision: current.revision };
}

async function guardedEdit<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (
      error instanceof InternalApiError &&
      error.status === 400 &&
      /unrecognized keys?.*(?:expected_page_id|require_live)/i.test(
        error.message
      )
    ) {
      throw new Error(
        'The server must support Wiki page identity checks. Upgrade the server and retry.'
      );
    }
    throw error;
  }
}

async function printArchivePreview(
  wiki: Editor,
  slug: string,
  path: string,
  json: boolean
) {
  const paths: string[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const preview = await wiki.previewArchive(slug, path, cursor);
    if (!Array.isArray(preview.paths))
      throw new Error(
        'The server must support Wiki archive previews. Upgrade the server and retry.'
      );
    for (const entry of preview.paths)
      paths.push(wikiSourcePathSchema.parse(entry));
    const next = preview.next_cursor;
    if (next == null) break;
    if (!preview.paths.length || cursors.has(next))
      throw new Error('Invalid Wiki archive preview cursor');
    cursors.add(next);
    cursor = wikiSourcePathSchema.parse(next);
  }
  process.exitCode = 1;
  if (json) return render({ paths, requires_confirmation: true }, { json });
  process.stdout.write(
    `Pass --yes to archive these Wiki pages:\n${paths.join('\n')}\n`
  );
}

export async function runWikiEditingCommand(
  wiki: Editor,
  command: WikiEditingCommand,
  json: boolean
) {
  if (command.action === 'search')
    return render(await wiki.search(command.query), { json });
  const { slug, path } = command;
  switch (command.action) {
    case 'history':
      return render(await wiki.listRevisions(slug, path), { json });
    case 'revision': {
      const result = await wiki.getRevision(slug, path, command.revision);
      if (command.markdown) {
        process.stdout.write(result.revision.body_md);
        return;
      }
      return render(result, { json });
    }
    case 'restore': {
      const version = await targetVersion(wiki, slug, path);
      const result = await guardedEdit(
        wiki.restorePage(slug, path, {
          revision: command.revision,
          ...version,
          require_live: true,
        })
      );
      if (result.status === 'conflict' || result.status === 'parent_missing')
        process.exitCode = 1;
      return render(result, { json });
    }
    case 'move': {
      const version = await targetVersion(wiki, slug, path);
      return render(
        await guardedEdit(
          wiki.movePage(slug, path, {
            to_path: command.toPath,
            ...version,
          })
        ),
        { json }
      );
    }
    case 'archive':
      return command.yes
        ? render(await wiki.archivePage(slug, path), { json })
        : printArchivePreview(wiki, slug, path, json);
  }
}
