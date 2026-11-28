import { Badge } from '@tuturuuu/ui/badge';
import type { WorldObject } from '@tuturuuu/worlds';
import { useId, useRef, useState } from 'react';
import {
  StudioGenerationPanel,
  type StudioGenerationRequest,
} from './StudioGenerationPanel.tsx';
import { StudioGeometryForm } from './StudioGeometryForm.tsx';
import { StudioHostingNotice } from './StudioHostingNotice.tsx';
import {
  isLocked,
  settleSave,
  type StudioCredits,
  type StudioDraft,
  type StudioGenerationState,
  type StudioSaveResult,
  type StudioSaveState,
} from './studio-state.ts';
import {
  fill,
  resolveStudioCopy,
  type StudioCopy,
  type SurfaceLocale,
} from './surface-copy.ts';

export type WorldsStudioViewProps = {
  wsId: string;
  initialDraft: StudioDraft;
  locale?: SurfaceLocale;
  copy?: Partial<StudioCopy>;
  /** Saves at the loaded revision; `stale` carries the newer draft. */
  onSaveDraft: (input: {
    wsId: string;
    revision: number;
    objects: WorldObject[];
  }) => Promise<StudioSaveResult>;
  /** False locks saving and generation for read-only members. */
  canEdit?: boolean;
  generation: StudioGenerationState;
  credits?: StudioCredits | null;
  onGenerate: (request: StudioGenerationRequest) => void;
  /** Writes the previewed draft at the loaded revision. */
  onApplyPreview: (revision: number) => Promise<StudioSaveResult>;
  onDiscardPreview: () => void;
  publishLabel?: string | null;
  customDomains?: readonly string[];
  initialSaveState?: StudioSaveState;
};

export function WorldsStudioView({
  wsId,
  initialDraft,
  locale = 'en',
  copy: overrides,
  onSaveDraft,
  canEdit = true,
  generation,
  credits,
  onGenerate,
  onApplyPreview,
  onDiscardPreview,
  publishLabel,
  customDomains,
  initialSaveState = canEdit ? { kind: 'idle' } : { kind: 'forbidden' },
}: WorldsStudioViewProps) {
  const copy = resolveStudioCopy(locale, overrides);
  const id = useId();
  const [draft, setDraft] = useState(initialDraft);
  const [saveState, setSaveState] = useState(initialSaveState);
  const [selectedId, setSelectedId] = useState(
    initialDraft.world.objects[0]?.id ?? ''
  );
  const inFlight = useRef(false);
  const { world } = draft;

  async function run(write: () => Promise<StudioSaveResult>) {
    if (isLocked(saveState) || inFlight.current) return;
    inFlight.current = true;
    setSaveState({ kind: 'saving' });
    try {
      const next = settleSave(draft, await write());
      setDraft(next.draft);
      setSaveState(next.state);
    } catch {
      setSaveState({ kind: 'unavailable' });
    } finally {
      inFlight.current = false;
    }
  }

  function save(object: WorldObject) {
    return run(() =>
      onSaveDraft({
        wsId,
        revision: draft.revision,
        objects: world.objects.map((item) =>
          item.id === object.id ? object : item
        ),
      })
    );
  }

  function loadLatest() {
    if (saveState.kind !== 'stale') return;
    const latest = saveState.latest;
    setDraft(latest);
    if (!latest.world.objects.some((object) => object.id === selectedId)) {
      setSelectedId(latest.world.objects[0]?.id ?? '');
    }
    setSaveState({ kind: 'idle' });
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-10 md:py-10"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h1
          id={`${id}-title`}
          className="font-semibold text-2xl tracking-tight"
        >
          {copy.title}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
          <Badge variant="outline">
            {fill(copy.revision, { revision: draft.revision })}
          </Badge>
          <span>
            {copy.bounds} {world.bounds.width} × {world.bounds.depth}
          </span>
        </div>
      </header>
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <section
          aria-label={copy.geometry}
          className="rounded-lg border border-border bg-card p-4 sm:p-6"
        >
          <StudioGeometryForm
            copy={copy}
            world={world}
            revision={draft.revision}
            selectedId={selectedId}
            saveState={saveState}
            onSelect={(objectId) => {
              setSelectedId(objectId);
              if (saveState.kind !== 'forbidden')
                setSaveState({ kind: 'idle' });
            }}
            onEdit={() => {
              if (!isLocked(saveState)) setSaveState({ kind: 'idle' });
            }}
            onSave={save}
            onLoadLatest={loadLatest}
          />
        </section>
        <div className="space-y-6">
          <div className="rounded-lg border border-border bg-card p-4">
            <StudioGenerationPanel
              copy={copy}
              state={generation}
              credits={credits}
              disabled={!canEdit || isLocked(saveState)}
              onGenerate={onGenerate}
              onApplyPreview={() =>
                void run(() => onApplyPreview(draft.revision))
              }
              onDiscardPreview={onDiscardPreview}
            />
          </div>
          <StudioHostingNotice
            copy={copy}
            label={publishLabel}
            customDomains={customDomains}
          />
        </div>
      </div>
    </section>
  );
}
