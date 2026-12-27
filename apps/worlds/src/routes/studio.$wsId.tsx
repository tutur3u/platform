import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { WorldsFlagGate } from '../components/shell/WorldsFlagGate.tsx';
import type { StudioGenerationRequest } from '../components/studio/StudioGenerationPanel.tsx';
import {
  mergePreviewObjects,
  type StudioDraft,
  type StudioGenerationState,
  type StudioSaveResult,
} from '../components/studio/studio-state.ts';
import {
  WorldsStudioView,
  type WorldsStudioViewProps,
} from '../components/studio/WorldsStudioView.tsx';
import type { WorldsLocale } from '../i18n/messages.ts';
import {
  useConsolidationEnabled,
  useWorldsLocale,
} from '../lib/route-state.ts';
import { type StudioWorkspace, worldsData } from '../lib/worlds-data.ts';

export const Route = createFileRoute('/studio/$wsId')({
  ssr: false,
  loader: ({ context, params }) =>
    context.consolidationEnabled
      ? worldsData().getStudioWorkspace(params.wsId)
      : null,
  component: StudioRoute,
});

type StudioActions = Pick<
  WorldsStudioViewProps,
  'onSaveDraft' | 'onGenerate' | 'onApplyPreview' | 'onDiscardPreview'
>;

export type StudioPageProps = StudioActions & {
  locale: WorldsLocale;
  consolidationEnabled: boolean;
  wsId: string;
  workspace: StudioWorkspace | null;
  generation: StudioGenerationState;
};

export function StudioPage({
  locale,
  consolidationEnabled,
  wsId,
  workspace,
  ...props
}: StudioPageProps) {
  return (
    <WorldsFlagGate locale={locale} consolidationEnabled={consolidationEnabled}>
      {workspace && (
        <WorldsStudioView
          key={wsId}
          wsId={wsId}
          locale={locale}
          initialDraft={workspace.draft}
          canEdit={workspace.canEdit}
          {...props}
        />
      )}
    </WorldsFlagGate>
  );
}

const unavailableSave: StudioSaveResult = { status: 'unavailable' };

function StudioRoute() {
  const { wsId } = Route.useParams();
  const data = worldsData();
  const [generation, setGeneration] = useState<StudioGenerationState>({
    status: 'idle',
  });

  async function generate(request: StudioGenerationRequest) {
    setGeneration({ status: 'dispatching' });
    try {
      setGeneration(await data.generateStudioDraft(wsId, request));
    } catch {
      setGeneration({ status: 'failed', reason: 'unavailable' });
    }
  }

  async function applyPreview(current: StudioDraft): Promise<StudioSaveResult> {
    if (generation.status !== 'preview') return unavailableSave;
    const { revision } = current;
    const objects = mergePreviewObjects(current, generation.draft);
    if (!objects) return { status: 'invalid' };
    const result = await data
      .saveStudioDraft({ wsId, revision, objects })
      .catch(() => unavailableSave);
    // The view adopts the saved draft from the result.
    if (result.status === 'ok') setGeneration({ status: 'idle' });
    return result;
  }

  return (
    <StudioPage
      locale={useWorldsLocale()}
      consolidationEnabled={useConsolidationEnabled()}
      wsId={wsId}
      workspace={Route.useLoaderData()}
      generation={generation}
      onSaveDraft={(input) =>
        data.saveStudioDraft(input).catch(() => unavailableSave)
      }
      onGenerate={(request) => void generate(request)}
      onApplyPreview={applyPreview}
      onDiscardPreview={() => setGeneration({ status: 'idle' })}
    />
  );
}
