'use client';

import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import { MEETING_NAME_MAX_LENGTH } from '../lib/meeting-display-name';
import type { MeetingTitleControl } from './meeting-title-control';

const TITLE_FIELD =
  '-mx-3 h-auto w-auto bg-transparent px-3 py-1 font-semibold text-xl tracking-tight shadow-none [--field-stroke:transparent] hover:bg-muted/60 hover:[--field-stroke:var(--border)] focus-visible:bg-background focus-visible:[--field-stroke:var(--border)] md:text-xl';

/** The confirmed title; keystrokes in the field do not re-render its readers. */
export function useMeetingTitle(control: MeetingTitleControl) {
  const title = () => control.read().title;
  return useSyncExternalStore(control.subscribe, title, title);
}

const subscribeToNothing = () => () => {};

/** Reports a failed save once, whichever stage is showing by then. */
export function useMeetingTitleFailure(control: MeetingTitleControl | null) {
  const t = useTranslations('meet.call');
  const shown = useSyncExternalStore(
    control?.subscribe ?? subscribeToNothing,
    () => control?.read().failed ?? false,
    () => false
  );
  useEffect(() => {
    if (!shown || !control?.read().failed) return;
    control.acknowledgeFailure();
    toast.error(t('title_save_failed'));
  }, [control, shown, t]);
}

/**
 * The meeting title as an inline field for the host, so a new meeting can be
 * named before anyone joins. It is editable from the New meeting click: the
 * room is reached only after Join, so the field cannot wait for it. Leaving
 * the field or pressing Enter confirms the title. The server decides who may
 * rename.
 */
export function PrejoinTitle({ control }: { control: MeetingTitleControl }) {
  const t = useTranslations('meet.call');
  const { subscribe, read } = control;
  const { title, edit } = useSyncExternalStore(subscribe, read, read);
  const field = useRef<HTMLInputElement>(null);
  // The next stage continues an edit where the last one left it.
  useLayoutEffect(() => {
    const { edit: continued } = control.read();
    if (!continued || !field.current) return;
    field.current.focus({ preventScroll: true });
    field.current.setSelectionRange(...continued.selection);
    // Focusing reported the field's own caret; the next stage needs this one.
    control.edit(continued);
  }, [control]);
  const track = ({ currentTarget }: SyntheticEvent<HTMLInputElement>) => {
    const { value, selectionStart, selectionEnd } = currentTarget;
    control.edit({
      text: value,
      selection: [selectionStart ?? value.length, selectionEnd ?? value.length],
    });
  };
  return (
    <Input
      aria-label={t('meeting_title')}
      className={TITLE_FIELD}
      id="prejoin-title"
      maxLength={MEETING_NAME_MAX_LENGTH}
      onBlur={control.commit}
      onChange={track}
      onFocus={track}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === 'Escape') control.edit(null);
      }}
      onSelect={track}
      placeholder={t('meeting_title_placeholder')}
      ref={field}
      value={edit?.text ?? title}
    />
  );
}
