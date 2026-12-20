'use client';

import { workspaceWiki } from '@tuturuuu/internal-api/wiki';

/** Query keys and fetchers shared by the wiki client components. */
export const wikiKeys = {
  root: ['wiki'] as const,
  all: (wsId: string) => ['wiki', wsId] as const,
  spaces: (wsId: string, actorId?: string) =>
    actorId === undefined
      ? (['wiki', wsId, 'spaces'] as const)
      : (['wiki', wsId, 'spaces', actorId] as const),
  space: (wsId: string, space: string, actorId?: string) =>
    actorId === undefined
      ? (['wiki', wsId, 'space', space] as const)
      : (['wiki', wsId, 'space', space, actorId] as const),
  recent: (wsId: string) => ['wiki', wsId, 'recent'] as const,
  starred: (wsId: string) => ['wiki', wsId, 'starred'] as const,
  search: (wsId: string, q: string, space?: string) =>
    ['wiki', wsId, 'search', q, space ?? null] as const,
  members: (wsId: string, space: string) =>
    ['wiki', wsId, 'members', space] as const,
  comments: (wsId: string, space: string, path: string, actorId?: string) =>
    actorId === undefined
      ? (['wiki', wsId, 'comments', space, path] as const)
      : (['wiki', wsId, 'comments', space, path, actorId] as const),
  revision: (wsId: string, space: string, path: string, revision: number) =>
    ['wiki', wsId, 'revision', space, path, revision] as const,
};

export function wikiClient(wsId: string) {
  return workspaceWiki(wsId);
}

/** Saves text as a file through an in-memory object URL. */
export function downloadText(name: string, content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: 'text/markdown;charset=utf-8' })
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** One Markdown document holding every exported file, in path order. */
export function combineWikiExport(
  files: readonly { name: string; content: string }[]
) {
  return [...files]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(
      (file) =>
        `<!-- ${file.name.replace(/--+/g, '-')} -->\n\n${file.content.trim()}\n`
    )
    .join('\n---\n\n');
}
