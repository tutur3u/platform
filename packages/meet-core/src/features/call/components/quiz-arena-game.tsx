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
      key="host-controls"
      view={full}
      busy={busy}
      onAction={act}
      onNewBoard={onNewBoard}
    />
  );
  const showQuestion =
    !!active && (meta.phase !== 'board' || active.status === 'revealed');
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 truncate font-extrabold text-base">
          {meta.title}
        </h3>
        {meta.source === 'mira' && (
          <MiraAttribution label={t('generated_by_mira')} className="ml-auto" />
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
      {/*
        One keyed list, so the host controls keep their state (the point
        target, a half-typed amount) when a pick or reveal moves them.
      */}
      {[
        focus && controls,
        canManage && meta.phase !== 'ended' && (
          <ParticipantPreview key="preview" live={live}>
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
        ),
        !meta.phase.startsWith('final') &&
          (focus ? (
            <QuizArenaTucked
              key="board"
              icon={LayoutGrid}
              label={t('board')}
              summary={t('tiles_left', {
                count: full.tiles.filter((x) => x.status === 'available')
                  .length,
                total: full.tiles.length,
              })}
            >
              <QuizArenaBoard view={full} busy={busy} onPick={pick} />
            </QuizArenaTucked>
          ) : (
            <QuizArenaBoard key="board" view={full} busy={busy} onPick={pick} />
          )),
        focus ? (
          <QuizArenaTucked
            key="leaderboard"
            icon={Trophy}
            label={t('leaderboard')}
          >
            <QuizArenaLeaderboard view={full} selfId={accountId} />
          </QuizArenaTucked>
        ) : (
          <QuizArenaLeaderboard
            key="leaderboard"
            view={full}
            selfId={accountId}
          />
        ),
        canManage && !guest && !focus && (
          <SaveQuestionsButton
            key="save"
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
        ),
        !focus && controls,
      ]}
    </>
  );
}
