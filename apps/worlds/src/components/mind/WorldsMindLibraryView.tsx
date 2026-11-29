import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useId, useRef, useState } from 'react';
import {
  type CreateBoardInput,
  MindCreateBoardDialog,
} from './MindCreateBoardDialog.tsx';
import {
  filterBoards,
  formatUpdatedAt,
  type MindBoardSummary,
  type MindCopy,
  mindBoardHref,
  resolveMindCopy,
  type SurfaceLocale,
} from './surface-copy.ts';

export type MindLibraryState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; boards: readonly MindBoardSummary[] };

export type WorldsMindLibraryViewProps = {
  wsId: string;
  state: MindLibraryState;
  locale?: SurfaceLocale;
  copy?: Partial<MindCopy>;
  /** Persists the board; reject to keep the dialog open with an error. */
  onCreateBoard: (input: CreateBoardInput) => Promise<void>;
  onRetry?: () => void;
  /** Builds board links; defaults to `/worlds/mind/{wsId}/boards/{boardId}`. */
  boardHref?: (wsId: string, boardId: string) => string;
  initialQuery?: string;
};

export function WorldsMindLibraryView({
  wsId,
  state,
  locale = 'en',
  copy: overrides,
  onCreateBoard,
  onRetry,
  boardHref = mindBoardHref,
  initialQuery = '',
}: WorldsMindLibraryViewProps) {
  const copy = resolveMindCopy(locale, overrides);
  const searchId = useId();
  const [query, setQuery] = useState(initialQuery);
  const [creating, setCreating] = useState(false);
  const createButton = useRef<HTMLButtonElement>(null);
  const noMatches =
    state.status === 'ready' &&
    state.boards.length > 0 &&
    filterBoards(state.boards, query).length === 0;

  return (
    <section
      aria-labelledby={`${searchId}-title`}
      className="mx-auto w-full max-w-5xl space-y-6"
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1
          id={`${searchId}-title`}
          className="font-semibold text-2xl tracking-tight"
        >
          {copy.libraryTitle}
        </h1>
        <Button
          ref={createButton}
          type="button"
          onClick={() => setCreating(true)}
        >
          {copy.createBoard}
        </Button>
      </header>
      <div className="grid gap-2 sm:max-w-sm">
        <Label htmlFor={searchId} className="sr-only">
          {copy.searchLabel}
        </Label>
        <Input
          id={searchId}
          type="search"
          value={query}
          placeholder={copy.searchPlaceholder}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p role="status" className="sr-only">
        {noMatches ? copy.noMatchesTitle : ''}
      </p>
      <LibraryBody
        copy={copy}
        locale={locale}
        state={state}
        query={query}
        wsId={wsId}
        boardHref={boardHref}
        onCreate={() => setCreating(true)}
        onRetry={onRetry}
      />
      <MindCreateBoardDialog
        copy={copy}
        open={creating}
        onOpenChange={setCreating}
        onCreate={onCreateBoard}
        returnFocusRef={createButton}
      />
    </section>
  );
}

function LibraryBody({
  copy,
  locale,
  state,
  query,
  wsId,
  boardHref,
  onCreate,
  onRetry,
}: {
  copy: MindCopy;
  locale: SurfaceLocale;
  state: MindLibraryState;
  query: string;
  wsId: string;
  boardHref: (wsId: string, boardId: string) => string;
  onCreate: () => void;
  onRetry?: () => void;
}) {
  switch (state.status) {
    case 'loading':
      return (
        <div aria-busy="true">
          <LoadingRegion srLabel={copy.loading}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Skeleton aria-hidden="true" className="h-28" radius="lg" />
              <Skeleton aria-hidden="true" className="h-28" radius="lg" />
              <Skeleton aria-hidden="true" className="h-28" radius="lg" />
            </div>
          </LoadingRegion>
        </div>
      );
    case 'error':
      return (
        <div role="alert" className="space-y-3">
          <p className="text-destructive text-sm">{copy.loadFailed}</p>
          {onRetry && (
            <Button type="button" variant="outline" onClick={onRetry}>
              {copy.retry}
            </Button>
          )}
        </div>
      );
    case 'ready': {
      if (state.boards.length === 0) {
        return (
          <Empty
            dashed
            title={copy.emptyTitle}
            description={copy.emptyDescription}
            action={
              <Button type="button" variant="outline" onClick={onCreate}>
                {copy.createBoard}
              </Button>
            }
          />
        );
      }
      const boards = filterBoards(state.boards, query);
      if (boards.length === 0) {
        return (
          <Empty
            compact
            title={copy.noMatchesTitle}
            description={copy.noMatchesDescription}
          />
        );
      }
      return (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {boards.map((board) => {
            const updated = formatUpdatedAt(locale, board.updatedAt);
            return (
              <li key={board.id} className="min-w-0">
                <a
                  href={boardHref(wsId, board.id)}
                  className="block h-full space-y-1 rounded-lg border border-border bg-card p-4 text-card-foreground shadow-elevation-1 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="line-clamp-2 block break-words font-medium">
                    {board.title}
                  </span>
                  {board.description && (
                    <span className="line-clamp-2 block text-muted-foreground text-sm">
                      {board.description}
                    </span>
                  )}
                  <span className="block text-muted-foreground text-xs">
                    {board.nodeCount !== undefined &&
                      `${board.nodeCount} ${copy.nodes} · ${board.edgeCount ?? 0} ${copy.edges}`}
                    {board.nodeCount !== undefined && updated && ' · '}
                    {updated && `${copy.updated} ${updated}`}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      );
    }
  }
}
