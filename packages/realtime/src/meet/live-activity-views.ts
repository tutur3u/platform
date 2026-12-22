import type { ActorLimitBuckets } from './actor-rate-limit';
import type {
  LiveActivityCommand,
  LiveActivitiesHost,
  LiveActivitiesMine,
  LiveActivitiesSnapshot,
} from './live-activities-schema';
import type { LiveParley } from './live-parley';
import {
  EMPTY_ACTIVITY_GAME,
  type LiveActivityGame,
  liveGameSnapshot,
} from './live-activity-game';

type AssessmentItem = Extract<
  LiveActivityCommand,
  { kind: 'assessment.set' }
>['items'][number] & {
  id: string;
};
// Answers stored before they carried a revision count as the first one.
type AssessmentResponse = Omit<
  LiveActivitiesHost['assessment']['responses'][number],
  'revision'
> & {
  revision?: number;
  /**
   * The author's room Mira on revision this response was stored under; the
   * assessment analysis reads the response only while it is still current.
   */
  mira?: { accountId: string; revision: number; order?: number };
};
type IcebreakerResponse = LiveActivitiesHost['icebreaker']['hidden'][number] & {
  hidden: boolean;
};
export type Activities = {
  assessment: Pick<
    LiveActivitiesSnapshot['assessment'],
    'status' | 'released'
  > & {
    /** Absent in state stored before a release ended its attempt. */
    sealed?: boolean;
    /** Absent in state stored before attempts had ids. */
    attempt?: string;
    items: AssessmentItem[];
    responses: AssessmentResponse[];
  };
  // The stored deck always has both sides; each view decides what leaves it.
  flashcards: {
    cards: LiveActivitiesHost['flashcards']['cards'];
    index: number;
    flipped: boolean;
    /** Self-study: everyone may flip and browse. Absent in older state. */
    study?: boolean;
    /** The saved deck on show. Absent when no deck was named. */
    deck?: string;
    progress: Record<string, string[]>;
  };
  game: LiveActivityGame;
  icebreaker: {
    prompt: string | null;
    /** Absent only in state stored before prompts had ids. */
    promptId?: string | null;
    responses: IcebreakerResponse[];
  };
  /** Absent until a Parley scenario is first presented in the room. */
  parley?: LiveParley;
  /**
   * The participant id each account's answers are stored under. It never
   * leaves the room, and is absent in state stored before devices were linked.
   */
  accounts?: Record<string, string>;
};

declare module './room' {
  interface MeetRoomSnapshot {
    liveActivities?: Activities;
    liveActivityLimits?: ActorLimitBuckets;
  }
}

export const EMPTY_ACTIVITIES: Activities = {
  assessment: {
    status: 'draft',
    released: false,
    sealed: false,
    items: [],
    responses: [],
  },
  flashcards: { cards: [], index: 0, flipped: false, progress: {} },
  game: EMPTY_ACTIVITY_GAME,
  icebreaker: { prompt: null, promptId: null, responses: [] },
};

/**
 * Whether an attempt can no longer simply reopen. A release seals it. One
 * stored without the seal may have released its key under rules that did not
 * record it, so once it has left draft it counts as sealed too.
 */
const isSealed = ({ status, released, sealed }: Activities['assessment']) =>
  released || (sealed ?? status !== 'draft');

/** Results are out only for closed answers, whatever the stored flags say. */
const resultsOut = ({ status, released }: Activities['assessment']) =>
  released && status === 'closed';

/**
 * Stored state as the rules read it. A release ends its attempt, so an
 * assessment stored as released while still open is closed, and the seal is
 * always recorded.
 */
export function settleActivities(state: Activities): Activities {
  const { assessment } = state;
  const sealed = isSealed(assessment);
  const status = assessment.released ? 'closed' : assessment.status;
  const unsettled =
    sealed !== assessment.sealed || status !== assessment.status;
  if (!unsettled) return state;
  return { ...state, assessment: { ...assessment, status, sealed } };
}

export const EMPTY_LIVE_ACTIVITIES_SNAPSHOT = publicView(EMPTY_ACTIVITIES);
export const EMPTY_LIVE_ACTIVITIES_MINE = mineView(EMPTY_ACTIVITIES, '');

export function publicView({
  assessment,
  flashcards,
  game,
  icebreaker,
  parley,
}: Activities): LiveActivitiesSnapshot {
  const counts = Object.fromEntries(assessment.items.map(({ id }) => [id, 0]));
  for (const { itemId } of assessment.responses)
    counts[itemId] = (counts[itemId] ?? 0) + 1;
  const released = resultsOut(assessment);
  return {
    assessment: {
      status: assessment.status,
      attemptId: assessment.attempt ?? null,
      released,
      sealed: isSealed(assessment),
      items: assessment.items.map(({ id, prompt, kind, options, answer }) => ({
        id,
        prompt,
        kind,
        options,
        ...(released && answer !== undefined ? { correct: answer } : {}),
      })),
      counts,
    },
    flashcards: {
      // Backs stay with managers. The room gets one back: the card on show,
      // while the host keeps it flipped. Self-study hands out every back.
      cards: flashcards.cards.map(({ id, front, back }, position) => ({
        id,
        front,
        ...(flashcards.study ||
        (flashcards.flipped && position === flashcards.index)
          ? { back }
          : {}),
      })),
      index: flashcards.index,
      flipped: flashcards.flipped,
      ...(flashcards.deck ? { deck: flashcards.deck } : {}),
      study: flashcards.study ?? false,
    },
    game: liveGameSnapshot(game),
    icebreaker: {
      prompt: icebreaker.prompt,
      promptId: icebreaker.promptId ?? null,
      responses: icebreaker.responses
        .filter(({ hidden }) => !hidden)
        .map(({ id, participantId, text }) => ({ id, participantId, text })),
    },
    // The stored scenario is public already: briefs never reach the room.
    ...(parley ? { parley } : {}),
  };
}

export function mineView(
  { assessment, flashcards, game, icebreaker }: Activities,
  actor: string
): LiveActivitiesMine {
  const choice = game.phase === 'idle' ? undefined : game.answers[actor];
  const reply = icebreaker.responses.find(
    ({ participantId }) => participantId === actor
  );
  return {
    assessment: Object.fromEntries(
      assessment.responses
        .filter(({ participantId }) => participantId === actor)
        .map(({ itemId, answer, choice, score, feedback }) => [
          itemId,
          {
            answer,
            choice,
            ...(resultsOut(assessment) ? { score, feedback } : {}),
          },
        ])
    ),
    flashcards: { known: flashcards.progress[actor] ?? [] },
    game:
      game.phase === 'idle' || choice === undefined
        ? {}
        : {
            roundId: game.rounds[game.index]?.id,
            choice,
          },
    icebreaker: reply
      ? { promptId: icebreaker.promptId ?? undefined, text: reply.text }
      : {},
  };
}

export function hostView({
  assessment,
  flashcards,
  game,
  icebreaker,
}: Activities): LiveActivitiesHost {
  return {
    assessment: {
      responses: assessment.responses.map(({ mira: _mira, ...response }) => ({
        ...response,
        revision: response.revision ?? 0,
      })),
      answers: Object.fromEntries(
        assessment.items.flatMap(({ id, answer }) =>
          answer === undefined ? [] : [[id, answer]]
        )
      ),
    },
    game: {
      rounds: game.rounds.map(({ id, prompt, options, answer, seconds }) => ({
        id,
        prompt,
        options,
        answer,
        seconds,
      })),
    },
    flashcards: {
      cards: flashcards.cards.map(({ id, front, back }) => ({
        id,
        front,
        back,
      })),
      progress: Object.entries(flashcards.progress).map(
        ([participantId, known]) => ({
          participantId,
          known: known.length,
        })
      ),
    },
    icebreaker: {
      hidden: icebreaker.responses
        .filter(({ hidden }) => hidden)
        .map(({ id, participantId, text }) => ({ id, participantId, text })),
    },
  };
}
