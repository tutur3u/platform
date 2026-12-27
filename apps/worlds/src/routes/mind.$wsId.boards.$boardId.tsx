import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import type { MindPatchProposal } from '../components/mind/MindPatchCard.tsx';
import {
  labsHandoffHref,
  mindLibraryHref,
} from '../components/mind/surface-copy.ts';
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
  onApplyPatch: (patchId: string) => Promise<void>;
  onDiscardPatch: (patchId: string) => void;
};

export function MindBoardPage({
  locale,
  consolidationEnabled,
  wsId,
  detail,
  onApplyPatch,
  ...actions
}: MindBoardPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [applies, setApplies] = useState<
    Record<string, MindPatchProposal['state'] | undefined>
  >({});

  async function applyPatch(patchId: string) {
    setApplies((current) => ({ ...current, [patchId]: 'applying' }));
    // The route reloads in the background, so keep the outcome until it lands.
    const state = await onApplyPatch(patchId).then(
      () => 'applied' as const,
      () => 'failed' as const
    );
    setApplies((current) => ({ ...current, [patchId]: state }));
  }

  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {detail && (
        <WorldsMindBoardFrame
          wsId={wsId}
          board={detail.board}
          locale={locale}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          // A reloaded patch that left `pending` outranks the local state.
          patches={detail.patches.map((patch) => ({
            ...patch,
            state:
              (patch.state === 'pending' && applies[patch.id]) || patch.state,
          }))}
          libraryHref={withWorldsLocale(mindLibraryHref(wsId), locale)}
          labsHref={withWorldsLocale(
            labsHandoffHref(wsId, detail.board.id),
            locale
          )}
          onApplyPatch={(patchId) => void applyPatch(patchId)}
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
      onApplyPatch={async (patchId) => {
        try {
          await data.applyMindPatch(wsId, patchId);
        } finally {
          void router.invalidate().catch(() => undefined);
        }
      }}
      // Discard is not connected; a failure leaves the proposal listed.
      onDiscardPatch={(patchId) =>
        void data
          .discardMindPatch(wsId, patchId)
          .catch(() => undefined)
          .then(() => router.invalidate())
      }
    />
  );
}
