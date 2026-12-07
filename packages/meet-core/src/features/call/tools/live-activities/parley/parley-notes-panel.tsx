'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  createMeetScenarioNote,
  listMeetScenarioNotes,
  type MeetScenarioNoteKind,
} from '@tuturuuu/internal-api/meet-call';
import { NotebookPen, Save } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Textarea } from '@tuturuuu/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ToolAction } from '../../tool-ui';
import { ActivityEmpty, ActivitySection } from '../activity-kit';

export const NOTE_KINDS = ['observation', 'decision', 'debrief'] as const;
export const NOTE_MAX_LENGTH = 8000;

export const scenarioNotesKey = (meetingId: string) =>
  ['meet', 'scenario-notes', meetingId] as const;

const isNoteKind = (value: string): value is MeetScenarioNoteKind =>
  (NOTE_KINDS as readonly string[]).includes(value);

/**
 * The facilitator's private observations, decisions and debrief for this
 * scenario session. They stay out of the room and out of shared meeting
 * notes. Mount it only for the meeting's host in an active scenario room.
 */
export function ParleyNotesPanel({
  meetingId,
  enabled,
}: {
  meetingId: string;
  enabled: boolean;
}) {
  const t = useTranslations('meet.call.live_activities.parley.notes');
  const id = useId();
  const client = useQueryClient();
  const [kind, setKind] = useState<MeetScenarioNoteKind>('observation');
  const [content, setContent] = useState('');
  const notes = useInfiniteQuery({
    queryKey: scenarioNotesKey(meetingId),
    queryFn: ({ pageParam }) =>
      listMeetScenarioNotes(meetingId, { page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length : null),
    enabled,
    retry: 1,
  });
  const save = useMutation({
    mutationFn: () =>
      createMeetScenarioNote(meetingId, { kind, content: content.trim() }),
    onSuccess: () => {
      setContent('');
      return client.invalidateQueries({
        queryKey: scenarioNotesKey(meetingId),
      });
    },
  });
  const draft = content.trim();
  const list = notes.data?.pages.flatMap((page) => page.notes) ?? [];
  return (
    <ActivitySection title={t('title')}>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft && !save.isPending) save.mutate();
        }}
      >
        <ToggleGroup
          type="single"
          variant="segmented"
          aria-label={t('kind')}
          value={kind}
          onValueChange={(next) => isNoteKind(next) && setKind(next)}
        >
          {NOTE_KINDS.map((entry) => (
            <ToggleGroupItem key={entry} value={entry}>
              {t(`kinds.${entry}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Label htmlFor={`${id}-content`} className="sr-only">
          {t('content')}
        </Label>
        <Textarea
          id={`${id}-content`}
          value={content}
          maxLength={NOTE_MAX_LENGTH}
          placeholder={t('placeholder')}
          onChange={(event) => setContent(event.target.value)}
        />
        {save.isError && (
          <p role="alert" className="text-destructive text-sm">
            {t('save_failed')}
          </p>
        )}
        <ToolAction
          icon={Save}
          type="submit"
          label={t('save')}
          variant="default"
          busy={save.isPending}
          disabled={!draft}
        />
      </form>
      {notes.isPending ? (
        <div className="space-y-2" aria-busy>
          <span className="sr-only">{t('loading')}</span>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : notes.isError ? (
        <div className="space-y-2">
          <ActivityEmpty>{t('load_failed')}</ActivityEmpty>
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => void notes.refetch()}
          >
            {t('retry')}
          </Button>
        </div>
      ) : list.length ? (
        <ul className="space-y-1.5" aria-label={t('title')}>
          {list.map((note) => (
            <li key={note.id} className="rounded-xl bg-muted/40 px-3 py-2">
              <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
                <NotebookPen aria-hidden className="size-3.5" />
                {isNoteKind(note.kind) ? t(`kinds.${note.kind}`) : note.kind}
              </p>
              <p className="wrap-break-word whitespace-pre-wrap text-sm">
                {note.content}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <ActivityEmpty>{t('empty')}</ActivityEmpty>
      )}
      {notes.hasNextPage && (
        <Button
          type="button"
          variant="ghost"
          className="w-full"
          disabled={notes.isFetchingNextPage}
          onClick={() => void notes.fetchNextPage()}
        >
          {t('more')}
        </Button>
      )}
    </ActivitySection>
  );
}
