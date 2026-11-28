'use client';

import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import type { World, WorldObject } from '@tuturuuu/worlds';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { WorldDraft } from '@/lib/worlds/draft-geometry';
import { saveWorldDraft } from './draft-actions';
import { WorldFloorPlanPreview } from './world-floor-plan-preview';
import { WorldGenerationPanel } from './world-generation-panel';
import { WorldHostingNotice } from './world-hosting-notice';
import { selectClass, WorldObjectForm } from './world-object-form';
import {
  isSaveLocked,
  type SaveState,
  WorldSaveStatus,
} from './world-save-status';

export function DraftLoadError() {
  const t = useTranslations('worlds.editor');
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <p role="alert">{t('load_failed')}</p>
      <Button
        type="button"
        variant="outline"
        onClick={() => window.location.reload()}
      >
        {t('retry_load')}
      </Button>
    </div>
  );
}

export function WorldEditor({
  wsId,
  initial,
}: {
  wsId: string;
  initial: WorldDraft;
}) {
  const t = useTranslations('worlds.editor');
  const [draft, setDraft] = useState(initial);
  const [loadedRevision, setLoadedRevision] = useState(initial.revision);
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const [selectedId, setSelectedId] = useState(
    initial.world.objects[0]?.id ?? ''
  );
  const [review, setReview] = useState<World | null>(null);
  const inFlight = useRef(false);
  const { world } = draft;
  const selected = world.objects.find(({ id }) => id === selectedId);
  const locked = isSaveLocked(state);

  function select(id: string) {
    if (locked) return;
    setSelectedId(id);
    setState({ kind: 'idle' });
  }

  async function save(next: WorldObject) {
    if (locked || inFlight.current) return;
    inFlight.current = true;
    setState({ kind: 'saving' });
    try {
      const result = await saveWorldDraft(wsId, {
        revision: draft.revision,
        geometry: world.objects.map((object) =>
          object.id === next.id ? next : object
        ),
      });
      switch (result.status) {
        case 'ok':
          setDraft(result.draft);
          setState({ kind: 'saved' });
          break;
        case 'stale':
          setState({ kind: 'stale', latest: result.draft });
          break;
        default:
          setState({ kind: result.status });
      }
    } catch {
      setState({ kind: 'unavailable' });
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <section
      aria-label={t('title')}
      className="mx-auto w-full max-w-6xl space-y-4 pb-8"
    >
      <WorldHostingNotice />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-6 lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">
              {review ? t('review_title') : t('sample')}
            </h2>
            <p className="text-muted-foreground text-sm">
              {t('bounds', {
                width: (review ?? world).bounds.width,
                depth: (review ?? world).bounds.depth,
              })}
            </p>
          </div>
          {review && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dynamic-orange/30 bg-dynamic-orange/10 px-3 py-2 text-sm">
              <p>{t('review_unsaved')}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReview(null)}
              >
                {t('review_exit')}
              </Button>
            </div>
          )}
          <WorldFloorPlanPreview
            key={review ? 'review' : 'draft'}
            world={review ?? world}
            selectedId={review ? undefined : selectedId}
            disabled={locked}
            preview={Boolean(review)}
            onSelect={review ? undefined : select}
          />
        </div>
        <div className="space-y-4">
          <div className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-6">
            {selected ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="world-object">{t('object')}</Label>
                  <select
                    id="world-object"
                    className={selectClass}
                    disabled={locked}
                    value={selectedId}
                    onChange={(event) => select(event.target.value)}
                  >
                    {world.objects.map(({ id }) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                </div>
                <WorldObjectForm
                  key={loadedRevision + ':' + selected.id}
                  object={selected}
                  bounds={world.bounds}
                  disabled={locked}
                  saving={state.kind === 'saving'}
                  onEdit={() => setState({ kind: 'idle' })}
                  onSave={save}
                />
              </>
            ) : (
              <p className="text-muted-foreground text-sm">{t('empty')}</p>
            )}
            <WorldSaveStatus
              state={state}
              onLoadLatest={(latest) => {
                setDraft(latest);
                setLoadedRevision(latest.revision);
                setState({ kind: 'idle' });
              }}
            />
          </div>
          <WorldGenerationPanel
            wsId={wsId}
            reviewing={Boolean(review)}
            onReview={setReview}
            onDiscard={() => setReview(null)}
          />
        </div>
      </div>
    </section>
  );
}
