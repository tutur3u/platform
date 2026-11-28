import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { mindLibraryHref } from '../components/mind/surface-copy.ts';
import { WorldsMindBoardFrame } from '../components/mind/WorldsMindBoardFrame.tsx';
import { withWorldsLocale } from '../components/shell/paths.ts';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { type MindBoardDetail, worldsData } from '../lib/worlds-data.ts';

export const Route = createFileRoute('/mind/$wsId/boards/$boardId')({
  ssr: false,
  loader: ({ context, params }) =>
    context.consolidationEnabled
      ? worldsData().getMindBoard(params.wsId, params.boardId)
      : null,
  component: MindBoardRoute,
});

export type MindBoardPageProps = {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  wsId: string;
  detail: MindBoardDetail | null;
  onProposePatch: (prompt: string) => Promise<void>;
  onApplyPatch: (patchId: string) => void;
  onDiscardPatch: (patchId: string) => void;
};

export function MindBoardPage({
  locale,
  consolidationEnabled,
  wsId,
  detail,
  ...actions
}: MindBoardPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {detail && (
        <WorldsMindBoardFrame
          wsId={wsId}
          board={detail.board}
          locale={locale}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          patches={detail.patches}
          libraryHref={withWorldsLocale(mindLibraryHref(wsId), locale)}
          {...actions}
        />
      )}
    </WorldsFlagGate>
  );
}

function MindBoardRoute() {
  const { wsId, boardId } = Route.useParams();
  const router = useRouter();
  const data = worldsData();
  // A failed apply or discard leaves the proposal listed after the reload.
  const settle = (write: Promise<void>) =>
    void write.catch(() => undefined).then(() => router.invalidate());
  return (
    <MindBoardPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      wsId={wsId}
      detail={Route.useLoaderData()}
      onProposePatch={async (prompt) => {
        await data.proposeMindPatch(wsId, boardId, prompt);
        await router.invalidate();
      }}
      onApplyPatch={(patchId) => settle(data.applyMindPatch(wsId, patchId))}
      onDiscardPatch={(patchId) => settle(data.discardMindPatch(wsId, patchId))}
    />
  );
}
