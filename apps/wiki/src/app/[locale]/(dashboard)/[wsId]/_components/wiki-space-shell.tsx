import type { ReactNode } from 'react';
import type { WikiSpaceContext } from '../_lib/context';
import { WikiSpaceShellFrame } from './wiki-space-shell-frame';
import type { WikiTreePage } from './wiki-space-tree';

export async function WikiSpaceShell({
  ctx,
  ws,
  activePath,
  children,
}: {
  ctx: WikiSpaceContext;
  ws: string;
  activePath?: string;
  children: ReactNode;
}) {
  const pages: WikiTreePage[] = ctx.pages.map(
    ({ id, path, title, position, revision }) => ({
      id,
      path,
      title,
      position,
      revision,
    })
  );

  return (
    <WikiSpaceShellFrame
      activePath={activePath}
      data={{
        wsId: ctx.wsId,
        space: {
          slug: ctx.space.slug,
          title: ctx.space.title,
          visibility: ctx.space.visibility,
        },
        pages,
        canEdit: ctx.access.canEdit,
      }}
      ws={ws}
    >
      {children}
    </WikiSpaceShellFrame>
  );
}
