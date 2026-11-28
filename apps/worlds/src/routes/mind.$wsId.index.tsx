import { createFileRoute, useRouter } from '@tanstack/react-router';
import type { CreateBoardInput } from '../components/mind/MindCreateBoardDialog.tsx';
import { mindBoardHref } from '../components/mind/surface-copy.ts';
import {
  type MindLibraryState,
  WorldsMindLibraryView,
} from '../components/mind/WorldsMindLibraryView.tsx';
import { withWorldsLocale } from '../components/shell/paths.ts';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { worldsData } from '../lib/worlds-data.ts';

/** A failed read becomes the library's retryable error state. */
export async function loadMindLibrary(wsId: string): Promise<MindLibraryState> {
  try {
    return { status: 'ready', boards: await worldsData().listMindBoards(wsId) };
  } catch {
    return { status: 'error' };
  }
}

export const Route = createFileRoute('/mind/$wsId/')({
  // Mind reads the viewer's platform session in the browser.
  ssr: false,
  loader: ({ context, params }) =>
    context.consolidationEnabled ? loadMindLibrary(params.wsId) : null,
  pendingComponent: MindLibraryPending,
  component: MindLibraryRoute,
});

export type MindLibraryPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  wsId: string;
  state: MindLibraryState | null;
  onCreateBoard: (input: CreateBoardInput) => Promise<void>;
  onRetry?: () => void;
};

export function MindLibraryPage({
  locale,
  consolidationEnabled,
  wsId,
  state,
  onCreateBoard,
  onRetry,
}: MindLibraryPageProps) {
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {state && (
        <WorldsMindLibraryView
          wsId={wsId}
          state={state}
          locale={locale}
          onCreateBoard={onCreateBoard}
          onRetry={onRetry}
          boardHref={(ws, board) =>
            withWorldsLocale(mindBoardHref(ws, board), locale)
          }
        />
      )}
    </WorldsFlagGate>
  );
}

function MindLibraryRoute() {
  const { wsId } = Route.useParams();
  const router = useRouter();
  return (
    <MindLibraryPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      wsId={wsId}
      state={Route.useLoaderData()}
      onCreateBoard={async (input) => {
        await worldsData().createMindBoard(wsId, input);
        await router.invalidate();
      }}
      onRetry={() => void router.invalidate()}
    />
  );
}

function MindLibraryPending() {
  const { wsId } = Route.useParams();
  return (
    <MindLibraryPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      wsId={wsId}
      state={{ status: 'loading' }}
      onCreateBoard={() => Promise.reject(new Error('Mind is loading'))}
    />
  );
}
