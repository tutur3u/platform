'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { WorldDraft } from '@/lib/worlds/draft-geometry';

export type SaveState =
  | {
      kind:
        | 'idle'
        | 'saving'
        | 'saved'
        | 'invalid'
        | 'unavailable'
        | 'forbidden';
    }
  | { kind: 'stale'; latest: WorldDraft };

/** Saving, a pending conflict and missing permission all lock the inspector. */
export function isSaveLocked(state: SaveState) {
  return (
    state.kind === 'saving' ||
    state.kind === 'stale' ||
    state.kind === 'forbidden'
  );
}

export function WorldSaveStatus({
  state,
  onLoadLatest,
}: {
  state: SaveState;
  onLoadLatest: (latest: WorldDraft) => void;
}) {
  const t = useTranslations('worlds.editor');
  switch (state.kind) {
    case 'idle':
    case 'saving':
      return null;
    case 'saved':
      return <p role="status">{t('saved')}</p>;
    case 'invalid':
      return <p role="alert">{t('invalid_draft')}</p>;
    case 'unavailable':
      return <p role="alert">{t('save_failed')}</p>;
    case 'forbidden':
      return <p role="alert">{t('save_forbidden')}</p>;
    case 'stale':
      return (
        <div className="space-y-2">
          <p role="alert">{t('stale')}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => onLoadLatest(state.latest)}
          >
            {t('load_latest')}
          </Button>
        </div>
      );
  }
}
