'use client';

import { Eye, EyeOff } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import {
  createContext,
  type ReactNode,
  useContext,
  useId,
  useState,
} from 'react';

const InPreview = createContext(false);

/**
 * True inside a participant preview. Components with page-wide side effects,
 * such as a keyboard shortcut, skip them there.
 */
export function useInParticipantPreview() {
  return useContext(InPreview);
}

/**
 * A live, read-only copy of what participants see, for hosts. The copy
 * renders the real participant component from the room's current state, and
 * its subtree is `inert`: nothing in it can be clicked, typed into or
 * focused, so a host can never vote, answer or submit from the preview.
 */
export function ParticipantPreview({
  children,
  defaultOpen = false,
  live = true,
}: {
  /** The participant component, fed a participant view and no-op actions. */
  children: ReactNode;
  defaultOpen?: boolean;
  /** False while the last read failed, so the copy may be out of date. */
  live?: boolean;
}) {
  const t = useTranslations('meet.call.participant_preview');
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="participant-preview"
      className="flex flex-col gap-2"
    >
      <div className="flex items-center gap-2">
        <h3
          id={`${id}-title`}
          className="flex min-w-0 flex-1 items-center gap-2 font-semibold text-sm"
        >
          {t('title')}
          {open && (
            <Badge variant={live ? 'success' : 'secondary'}>
              {t(live ? 'live' : 'stale')}
            </Badge>
          )}
        </h3>
        <Button
          type="button"
          size="sm"
          variant={open ? 'secondary' : 'outline'}
          shape="pill"
          className="pointer-coarse:min-h-11"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <EyeOff aria-hidden className="size-4" />
          ) : (
            <Eye aria-hidden className="size-4" />
          )}
          {t(open ? 'hide' : 'show')}
        </Button>
      </div>
      {open && (
        <div
          id={`${id}-body`}
          className="flex flex-col gap-2 rounded-2xl border border-dashed bg-muted/30 p-2"
        >
          <p className="px-1 text-muted-foreground text-xs">{t('read_only')}</p>
          <div
            inert
            data-testid="participant-preview-body"
            className="pointer-events-none flex select-none flex-col gap-3"
          >
            <InPreview.Provider value>{children}</InPreview.Provider>
          </div>
        </div>
      )}
    </section>
  );
}

/** Open state for a preview whose toggle and body render apart. */
export function useParticipantPreviewToggle(defaultOpen = false) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return { open, setOpen, bodyId: `${id}-body` };
}

type PreviewToggleState = ReturnType<typeof useParticipantPreviewToggle>;

/** The preview's show and hide pill, for an activity's own toolbar. */
export function ParticipantPreviewToggle({
  state: { open, setOpen, bodyId },
}: {
  state: PreviewToggleState;
}) {
  const t = useTranslations('meet.call.participant_preview');
  return (
    <Button
      type="button"
      size="sm"
      variant={open ? 'secondary' : 'outline'}
      shape="pill"
      className="pointer-coarse:min-h-11"
      aria-expanded={open}
      aria-controls={open ? bodyId : undefined}
      onClick={() => setOpen((value) => !value)}
    >
      {open ? (
        <EyeOff aria-hidden className="size-4" />
      ) : (
        <Eye aria-hidden className="size-4" />
      )}
      {t(open ? 'hide' : 'show')}
    </Button>
  );
}

/**
 * The read-only participant copy for a toolbar `ParticipantPreviewToggle`;
 * it renders only while the toggle is open.
 */
export function ParticipantPreviewBody({
  state: { open, bodyId },
  live = true,
  children,
}: {
  state: PreviewToggleState;
  live?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations('meet.call.participant_preview');
  if (!open) return null;
  return (
    <section
      id={bodyId}
      aria-labelledby={`${bodyId}-title`}
      data-testid="participant-preview"
      className="flex flex-col gap-2 rounded-2xl border border-dashed bg-muted/30 p-2 motion-safe:animate-(--animate-fade-up)"
    >
      <div className="flex flex-wrap items-center gap-2 px-1">
        <h3 id={`${bodyId}-title`} className="font-semibold text-sm">
          {t('title')}
        </h3>
        <Badge variant={live ? 'success' : 'secondary'}>
          {t(live ? 'live' : 'stale')}
        </Badge>
        <p className="text-muted-foreground text-xs">{t('read_only')}</p>
      </div>
      <div
        inert
        data-testid="participant-preview-body"
        className="pointer-events-none flex select-none flex-col gap-3"
      >
        <InPreview.Provider value>{children}</InPreview.Provider>
      </div>
    </section>
  );
}

/** Actions from the preview go nowhere; `false` tells a sender nothing was sent. */
export const ignorePreviewAction = (..._args: unknown[]) => false;
