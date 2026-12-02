'use client';

import {
  Download,
  Flag,
  Gamepad2,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from '@tuturuuu/icons';
import type { QuizArenaFullView } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  quizArenaExportUrl,
  type useCallQuizArena,
} from '../lib/quiz-arena-client';
import { arenaRefusalKey } from '../lib/quiz-arena-answer-status';
import { pendingArenaView } from '../lib/quiz-arena-optimistic';
import {
  drawnArenaActions,
  useQuizArenaActions,
} from '../lib/use-quiz-arena-actions';
import type { QuizArenaActionResult } from '../server/quiz-arena';
import { ActivityPanel, type ActivityState } from '../tools/activity-panel';
import { useRoomClockSkew } from '../tools/context';
import { ControlButton } from './control-bar';
import { QuizArenaBuilder } from './quiz-arena-builder';
import { QuizArenaGame } from './quiz-arena-game';
import { MiraStatus, Pill } from './quiz-arena-kit';
import { useQuizArenaSounds } from './quiz-arena-sounds';
import {
  ARENA_STATE_ACTIONS,
  arenaRefusalContext,
  useRefusalShown,
} from './use-arena-refusal';
import { MiraBlockedNotice } from '../../meet-ai-refusal/mira-blocked-notice';

type ArenaQuery = ReturnType<typeof useCallQuizArena>;
const LIVE_PHASES = new Set(['question', 'final_wager', 'final_answer']);

export function QuizArenaControl({
  announced = false,
  query,
  open,
  onClick,
}: {
  query: ArenaQuery;
  open: boolean;
  announced?: boolean;
  onClick: () => void;
}) {
  const t = useTranslations('meet.call.quizArena');
  const live =
    announced ||
    (query.data?.kind === 'full' && LIVE_PHASES.has(query.data.meta.phase));
  return (
    <ControlButton
      active={open}
      attention={live && !open}
      icon={Gamepad2}
      label={live ? t('live_indicator') : t('title')}
      onClick={onClick}
    />
  );
}

function errorKey(error: unknown, action?: string) {
  const { code } = (error ?? {}) as { code?: string };
  if (
    code === 'upskii_empty' ||
    code === 'upskii_forbidden' ||
    code === 'upskii_not_found'
  )
    return code;
  return arenaRefusalKey(error, action) ?? 'action_error';
}

export function QuizArenaPanel({
  guest = false,
  accountId,
  meetingId,
  query,
  onClose,
}: {
  accountId: string;
  meetingId: string;
  query: ArenaQuery;
  guest?: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('meet.call.quizArena');
  const locale = useLocale() === 'vi' ? 'vi' : 'en';
  const [builderOpen, setBuilderOpen] = useState(false);
  const [miraUnavailable, setMiraUnavailable] = useState(false);
  const [courses, setCourses] = useState<NonNullable<
    QuizArenaActionResult['courses']
  > | null>(null);
  const view = query.data;
  const sounds = useQuizArenaSounds(view?.kind === 'full' ? view : undefined);
  const { mutation, accepted } = useQuizArenaActions(meetingId, accountId, {
    onStart: (action) => {
      if (action.action === 'mira_generate_board') setMiraUnavailable(false);
    },
    onResult: (result, action) => {
      if (action.action === 'list_upskii') {
        setCourses(result.courses ?? []);
        return true;
      }
      if (action.action === 'mira_generate_board' && result.ok === false) {
        setMiraUnavailable(true);
        return true;
      }
      if (action.action === 'import_upskii' && result.skipped)
        toast.info(t('import_skipped', { count: result.skipped }));
      if (action.action === 'buzz') sounds.buzz();
      if (
        action.action === 'mira_generate_board' ||
        action.action === 'import_upskii' ||
        action.action === 'bank_reuse'
      )
        setBuilderOpen(false);
      return false;
    },
  });
  const busy = mutation.isPending;
  const act = mutation.mutate;
  // The cache holds what the room confirmed (and the preview shows that);
  // this person's own unconfirmed pick or answer is drawn on top.
  const shown = pendingArenaView(
    view,
    drawnArenaActions(mutation, accepted, view),
    useRoomClockSkew() ?? 0
  );
  const full: QuizArenaFullView | null = shown?.kind === 'full' ? shown : null;
  const confirmed: QuizArenaFullView | null =
    view?.kind === 'full' ? view : null;
  const canManage = view?.canManage ?? false;
  // A refused play or pick explains the state it was read against, not a
  // later one. Other failures, such as a blocked Mira generation, stay.
  const stateBound =
    mutation.isError &&
    ARENA_STATE_ACTIONS.has(mutation.variables?.action ?? '');
  const refusalShown = useRefusalShown(
    stateBound ? mutation.submittedAt : null,
    arenaRefusalContext(confirmed, accountId, guest),
    !query.isFetching
  );
  const showBuilder = canManage && (view?.kind === 'empty' || builderOpen);
  const meta = full?.meta;
  const state: ActivityState = query.isPending
    ? { kind: 'loading' }
    : query.isError && !query.data
      ? {
          kind: 'error',
          title: t('load_error'),
          onRetry: () => void query.refetch(),
          retrying: query.isFetching,
        }
      : { kind: 'ready' };
  return (
    <ActivityPanel
      title={t('title')}
      icon={Gamepad2}
      status={
        meta && (
          <>
            <Pill>
              {meta.answerMode === 'buzz_in' ? (
                <Zap aria-hidden />
              ) : (
                <Users aria-hidden />
              )}
              {meta.answerMode === 'buzz_in'
                ? t('mode_buzz_in')
                : t('mode_all_answer')}
            </Pill>
            <Pill>
              {meta.playMode === 'teams'
                ? t('mode_teams')
                : t('mode_individual')}
            </Pill>
            {meta.finalCategory && (
              <Pill
                className={
                  meta.phase.startsWith('final')
                    ? 'bg-primary text-primary-foreground'
                    : undefined
                }
              >
                <Flag aria-hidden />
                {t('final_round')}
              </Pill>
            )}
          </>
        )
      }
      actions={
        <>
          <Button
            size="icon"
            variant="ghost"
            className="size-8 shrink-0 rounded-full pointer-coarse:size-11"
            aria-pressed={sounds.enabled}
            aria-label={t('sound_effects')}
            onClick={() => sounds.setEnabled(!sounds.enabled)}
          >
            {sounds.enabled ? (
              <Volume2 className="size-4" />
            ) : (
              <VolumeX className="size-4" />
            )}
          </Button>
          {canManage && full && (
            <>
              <Button
                asChild
                size="icon"
                variant="ghost"
                className="size-8 shrink-0 rounded-full pointer-coarse:size-11"
              >
                <a
                  href={quizArenaExportUrl(meetingId, 'csv')}
                  aria-label={t('export_csv')}
                  download
                >
                  <Download className="size-4" />
                </a>
              </Button>
              <Button
                asChild
                size="sm"
                variant="ghost"
                className="rounded-full"
              >
                <a href={quizArenaExportUrl(meetingId, 'json')} download>
                  {t('export_json')}
                </a>
              </Button>
            </>
          )}
        </>
      }
      closeLabel={t('close_panel')}
      onClose={onClose}
      state={state}
      busy={busy}
    >
      {query.isError && query.data && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 text-sm"
        >
          {t('load_error')}
          <Button
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            size="sm"
            variant="outline"
          >
            {t('retry')}
          </Button>
        </div>
      )}
      {mutation.isError && (refusalShown || !stateBound) && (
        <MiraBlockedNotice
          error={mutation.error}
          meetingId={meetingId}
          retry={() => mutation.mutate(mutation.variables!)}
        >
          <p role="alert" className="text-destructive text-sm">
            {t(errorKey(mutation.error, mutation.variables?.action))}
          </p>
        </MiraBlockedNotice>
      )}
      {meta?.pickedBy === 'mira' && meta.phase === 'question' && (
        <MiraStatus>{t('mira_picked')}</MiraStatus>
      )}
      {showBuilder && (
        <QuizArenaBuilder
          busy={busy}
          meetingId={meetingId}
          accountId={accountId}
          locale={locale}
          miraUnavailable={miraUnavailable}
          courses={courses}
          onAction={act}
          onCancel={full ? () => setBuilderOpen(false) : undefined}
        />
      )}
      {view?.kind === 'empty' && !canManage && (
        <p className="text-muted-foreground text-sm">
          {t('empty_participant')}
        </p>
      )}
      {full && (
        <QuizArenaGame
          view={full}
          confirmed={confirmed ?? full}
          accountId={accountId}
          meetingId={meetingId}
          guest={guest}
          busy={busy}
          building={showBuilder}
          onAction={act}
          onNewBoard={() => setBuilderOpen(true)}
          live={!query.isError}
        />
      )}
    </ActivityPanel>
  );
}
