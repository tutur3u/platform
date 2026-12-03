'use client';

import { LayoutGrid, Trophy } from '@tuturuuu/icons';
import type { QuizArenaFullView } from '@tuturuuu/realtime/meet/room-quiz-arena';
import { useTranslations } from 'next-intl';
import { participantArenaView } from '../lib/participant-views';
import { arenaAnswerStatus } from '../lib/quiz-arena-answer-status';
import type { QuizArenaAction } from '../server/quiz-arena';
import { SaveQuestionsButton } from '../tools/question-bank/save-button';
import {
  ignorePreviewAction,
  ParticipantPreview,
} from '../tools/participant-preview';
import { bankArenaTile } from '../tools/question-bank/sources';
import { QuizArenaAnswerStatus } from './quiz-arena-answer-status';
import { QuizArenaBoard } from './quiz-arena-board';
import { QuizArenaHostControls } from './quiz-arena-host-controls';
import { MiraAttribution, Pill } from './quiz-arena-kit';
import { QuizArenaLeaderboard } from './quiz-arena-leaderboard';
import { QuizArenaQuestion } from './quiz-arena-question';
import { QuizArenaTucked } from './quiz-arena-tucked';

const LIVE_PHASES = new Set(['question', 'final_wager', 'final_answer']);

/** The tile on screen: the open one, the final, or the last one revealed. */
export function activeArenaTile(view: QuizArenaFullView) {
  const { meta } = view;
  return (
    view.tiles.find(({ id }) => id === meta.activeTileId) ??
    (view.finalTile &&
    (view.finalTile.status === 'active' || meta.phase === 'ended')
      ? view.finalTile
      : undefined) ??
    view.tiles.filter(({ status }) => status === 'revealed').at(-1)
  );
}

/**
 * The running game. While a question is live, a host sees it with its
 * controls first; the board and the leaderboard fold away until it resolves.
 */
export function QuizArenaGame({
  view: full,
  confirmed = full,
  accountId,
  meetingId,
  guest,
  busy,
  building,
  onAction: act,
  onNewBoard,
  live = true,
}: {
  view: QuizArenaFullView;
  /** The room's view without this screen's pending action, for the preview. */
  confirmed?: QuizArenaFullView;
  accountId: string;
  meetingId: string;
  guest: boolean;
  busy: boolean;
  building: boolean;
  onAction: (action: QuizArenaAction) => void;
  onNewBoard: () => void;
  /** False while the last read failed. */
  live?: boolean;
}) {
  const t = useTranslations('meet.call.quizArena');
  const { meta, canManage } = full;
  const active = activeArenaTile(full);
  const focus = canManage && LIVE_PHASES.has(meta.phase) && !building;
  const pick = (tileId: string) => act({ action: 'pickTile', tileId });
  const status = arenaAnswerStatus(full, active, accountId, guest);
  const controls = canManage && (
    <QuizArenaHostControls
      view={full}
      busy={busy}
      onAction={act}
      onNewBoard={onNewBoard}
    />
  );
  const showQuestion =
    !!active && (meta.phase !== 'board' || active.status === 'revealed');
  const preview = canManage && meta.phase !== 'ended' && (
    <ParticipantPreview live={live}>
      <QuizArenaGame
        view={participantArenaView(confirmed)}
        accountId=""
        meetingId={meetingId}
        guest={false}
        busy={false}
        building={false}
        onAction={ignorePreviewAction}
        onNewBoard={ignorePreviewAction}
      />
    </ParticipantPreview>
  );
  const board =
    !meta.phase.startsWith('final') &&
    (focus ? (
      <QuizArenaTucked
        icon={LayoutGrid}
        label={t('board')}
        summary={t('tiles_left', {
          count: full.tiles.filter((x) => x.status === 'available').length,
          total: full.tiles.length,
        })}
      >
        <QuizArenaBoard view={full} busy={busy} onPick={pick} />
      </QuizArenaTucked>
    ) : (
      <QuizArenaBoard view={full} busy={busy} onPick={pick} />
    ));
  // A running question folds the standings on narrow panes only; the wide
  // side column has room to keep them open.
  const leaderboard = focus ? (
    <>
      <div className="@5xl/arena:hidden">
        <QuizArenaTucked icon={Trophy} label={t('leaderboard')}>
          <QuizArenaLeaderboard view={full} selfId={accountId} />
        </QuizArenaTucked>
      </div>
      <div className="hidden @5xl/arena:block">
        <QuizArenaLeaderboard view={full} selfId={accountId} />
      </div>
    </>
  ) : (
    <QuizArenaLeaderboard view={full} selfId={accountId} />
  );
  const save = canManage && !guest && !focus && (
    <SaveQuestionsButton
      meetingId={meetingId}
      disabled={busy}
      questions={[
        ...full.tiles,
        ...(full.finalTile ? [full.finalTile] : []),
      ].flatMap((tile) => {
        const question = bankArenaTile(tile);
        return question ? [question] : [];
      })}
    />
  );
  // Narrow panes keep one column, ordered for the moment: while a question
  // runs the host controls come first, otherwise last. Wide panes split the
  // game from a sticky side column of standings, save and controls (first
  // while a question runs). The controls stay one element in one parent, so
  // they keep their state (the point target, a half-typed amount) either way.
  return (
    <div className="@container/arena">
      <div className="flex flex-col gap-3 @5xl/arena:grid @5xl/arena:grid-cols-3 @5xl/arena:items-start @5xl/arena:gap-6">
        <div className="contents @5xl/arena:col-span-2 @5xl/arena:flex @5xl/arena:min-w-0 @5xl/arena:flex-col @5xl/arena:gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 truncate font-extrabold text-base @5xl/arena:text-lg">
              {meta.title}
            </h3>
            {meta.source === 'mira' && (
              <MiraAttribution
                label={t('generated_by_mira')}
                className="ml-auto"
              />
            )}
            {meta.source === 'upskii' && (
              <Pill className="ml-auto">{t('imported_from_upskii')}</Pill>
            )}
            {meta.source === 'starter' && (
              <Pill className="ml-auto">{t('starter_board')}</Pill>
            )}
          </div>
          {meta.phase === 'ended' && (
            <p className="font-extrabold text-lg">{t('game_over')}</p>
          )}
          {status?.kind === 'waiting_host' && (
            <QuizArenaAnswerStatus status={status} />
          )}
          {active && showQuestion && (
            <QuizArenaQuestion
              view={full}
              selfId={accountId}
              tile={active}
              busy={busy}
              locked={guest && active.myAnswer !== null}
              status={status?.kind === 'waiting_host' ? null : status}
              onAction={act}
            />
          )}
          {preview && (
            <div className="order-2 @5xl/arena:order-none">{preview}</div>
          )}
          {board && (
            <div className="order-3 @5xl/arena:order-none">{board}</div>
          )}
        </div>
        <div className="contents @5xl/arena:sticky @5xl/arena:top-0 @5xl/arena:flex @5xl/arena:min-w-0 @5xl/arena:flex-col @5xl/arena:gap-3">
          {controls && (
            <div
              className={
                focus
                  ? 'order-1 @5xl/arena:order-first'
                  : 'order-6 @5xl/arena:order-last'
              }
            >
              {controls}
            </div>
          )}
          <div className="order-4 @5xl/arena:order-none">{leaderboard}</div>
          {save && <div className="order-5 @5xl/arena:order-none">{save}</div>}
        </div>
      </div>
    </div>
  );
}
