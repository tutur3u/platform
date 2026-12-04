import type { MeetActivityKind } from '@tuturuuu/internal-api/meet-call';
import type { LiveActivityCommand } from '@tuturuuu/realtime/meet';
import {
  type LiveActivitiesView,
  liveActivitiesRoom,
} from '../tools/live-activities/activities-store';
import { progressTotals } from '../tools/live-activities/flashcards/deck-model';

/** The largest instance metadata the server saves, in UTF-8 bytes. */
export const ACTIVITY_INSTANCE_METADATA_MAX_BYTES = 65_536;

/** Whether `metadata` fits the server's saved-instance size limit. */
export function fitsActivityInstanceMetadata(
  metadata: Record<string, unknown>
): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(metadata)).byteLength <=
    ACTIVITY_INSTANCE_METADATA_MAX_BYTES
  );
}

/**
 * Reads a serializable snapshot of the room's current live-activity content
 * for the given activity kind, so it can be persisted on the active series
 * instance before switching or starting fresh.
 */
export function readLiveActivitySnapshotMetadata(
  meetingId: string,
  kind: MeetActivityKind
): Record<string, unknown> | null {
  const view = liveActivitiesRoom(meetingId).read();
  switch (kind) {
    case 'live-flashcards': {
      const cards =
        view.host?.flashcards.cards.map(({ front, back }) => ({
          front,
          back,
        })) ?? [];
      if (cards.length === 0) return null;
      // Room totals only: no participant or guest ids are saved on a deck.
      const participants = view.host?.flashcards.progress ?? [];
      return participants.length > 0
        ? {
            cards,
            progress: progressTotals(
              participants,
              cards.length,
              new Date().toISOString()
            ),
          }
        : { cards };
    }
    case 'live-game': {
      const rounds =
        view.host?.game.rounds.map(({ prompt, options, answer, seconds }) => ({
          prompt,
          options: [...options],
          answer,
          seconds,
        })) ?? [];
      return rounds.length > 0 ? { rounds } : null;
    }
    case 'live-assessment': {
      const hostAnswers = view.host?.assessment.answers;
      const items = view.snapshot.assessment.items.map(
        ({ id, prompt, kind: itemKind, options, correct }) => {
          const answer = hostAnswers?.[id] ?? correct;
          return {
            prompt,
            kind: itemKind,
            ...(itemKind === 'choice' && options
              ? { options: [...options] }
              : {}),
            ...(itemKind === 'choice' && answer !== undefined
              ? { answer }
              : {}),
          };
        }
      );
      return items.length > 0 ? { items } : null;
    }
    case 'live-icebreaker': {
      const prompt = view.snapshot.icebreaker.prompt;
      return prompt ? { prompt } : null;
    }
    default:
      return null;
  }
}

/**
 * Checks whether the live room currently holds no authored state for `kind`,
 * so hydrating a persisted series snapshot will not overwrite active room work.
 */
export function isLiveActivityRoomEmpty(
  meetingId: string,
  kind: MeetActivityKind
): boolean {
  const view = liveActivitiesRoom(meetingId).read();
  switch (kind) {
    case 'live-flashcards':
      return view.snapshot.flashcards.cards.length === 0;
    case 'live-game':
      return (
        view.snapshot.game.phase === 'idle' &&
        (view.host?.game.rounds.length ?? 0) === 0
      );
    case 'live-assessment':
      return (
        view.snapshot.assessment.status === 'draft' &&
        view.snapshot.assessment.items.length === 0
      );
    case 'live-icebreaker':
      return view.snapshot.icebreaker.prompt === null;
    default:
      return false;
  }
}

/**
 * Builds the live-activity command that restores `metadata` (or clears state
 * when `clear` is true for a fresh instance).
 */
export function buildLiveActivityRestoreCommand(
  kind: MeetActivityKind,
  metadata: Record<string, unknown> | undefined,
  clear = false,
  deck?: string
): LiveActivityCommand | null {
  switch (kind) {
    case 'live-flashcards': {
      const named = deck ? { deck } : {};
      if (clear) return { kind: 'flashcards.set', cards: [], ...named };
      const cards = Array.isArray(metadata?.cards) ? metadata.cards : null;
      return cards
        ? ({
            kind: 'flashcards.set',
            cards: cards as Extract<
              LiveActivityCommand,
              { kind: 'flashcards.set' }
            >['cards'],
            ...named,
          } satisfies LiveActivityCommand)
        : null;
    }
    case 'live-game': {
      if (clear) return { kind: 'game.set', rounds: [] };
      const rounds = Array.isArray(metadata?.rounds) ? metadata.rounds : null;
      return rounds
        ? ({
            kind: 'game.set',
            rounds: rounds as Extract<
              LiveActivityCommand,
              { kind: 'game.set' }
            >['rounds'],
          } satisfies LiveActivityCommand)
        : null;
    }
    case 'live-assessment': {
      if (clear) return { kind: 'assessment.set', items: [] };
      const items = Array.isArray(metadata?.items) ? metadata.items : null;
      return items
        ? ({
            kind: 'assessment.set',
            items: items as Extract<
              LiveActivityCommand,
              { kind: 'assessment.set' }
            >['items'],
          } satisfies LiveActivityCommand)
        : null;
    }
    case 'live-icebreaker': {
      if (clear) return { kind: 'icebreaker.prompt', text: null };
      const prompt =
        typeof metadata?.prompt === 'string' ? metadata.prompt : null;
      return prompt ? { kind: 'icebreaker.prompt', text: prompt } : null;
    }
    default:
      return null;
  }
}

/**
 * Applies a persisted snapshot (or fresh reset) to the room's live-activity
 * store. `replace` makes the room show exactly the instance: an instance with
 * no saved content empties the room instead of leaving the previous
 * instance's content on screen under the new instance's name.
 */
export function applyLiveActivityInstanceToRoom(
  meetingId: string,
  kind: MeetActivityKind,
  metadata: Record<string, unknown> | undefined,
  options: {
    clear?: boolean;
    onlyIfEmpty?: boolean;
    replace?: boolean;
    /** The saved instance the content belongs to, for rooms that track it. */
    deck?: string;
  } = {}
): boolean {
  if (options.onlyIfEmpty && !isLiveActivityRoomEmpty(meetingId, kind))
    return false;
  const command =
    buildLiveActivityRestoreCommand(
      kind,
      metadata,
      Boolean(options.clear),
      options.deck
    ) ??
    (options.replace
      ? buildLiveActivityRestoreCommand(kind, {}, true, options.deck)
      : null);
  if (!command) return false;
  return liveActivitiesRoom(meetingId).send(command);
}

/**
 * Whether the room confirmed its state and sent this manager the full view,
 * so a save reads real content rather than a view that has not loaded.
 */
export function isLiveActivityRoomReady(meetingId: string): boolean {
  const view = liveActivitiesRoom(meetingId).read();
  return view.host !== null && !view.stale;
}

/** The saved form of an empty room for `kind`. */
export function emptyLiveActivityMetadata(
  kind: MeetActivityKind
): Record<string, unknown> | null {
  switch (kind) {
    case 'live-flashcards':
      return { cards: [] };
    case 'live-game':
      return { rounds: [] };
    case 'live-assessment':
      return { items: [] };
    case 'live-icebreaker':
      return { prompt: null };
    default:
      return null;
  }
}

/** Whether switching instances of `kind` replaces the room's live content. */
export function restoresLiveActivityContent(kind: MeetActivityKind): boolean {
  return buildLiveActivityRestoreCommand(kind, {}, true) !== null;
}

/** How many items (cards, rounds, questions) a saved instance holds. */
export function instanceItemCount(
  kind: MeetActivityKind,
  metadata: Record<string, unknown> | undefined
): number | null {
  const key =
    kind === 'live-flashcards'
      ? 'cards'
      : kind === 'live-game'
        ? 'rounds'
        : kind === 'live-assessment'
          ? 'items'
          : null;
  if (!key) return null;
  const list = metadata?.[key];
  return Array.isArray(list) ? list.length : 0;
}

/**
 * Identifies the content the room shows for `kind`, so readers can tell when
 * the host replaced it (a deck switch issues new card ids for everyone).
 */
export function liveActivityContentKey(
  view: LiveActivitiesView,
  kind: MeetActivityKind
): string {
  switch (kind) {
    case 'live-flashcards':
      return view.snapshot.flashcards.cards.map(({ id }) => id).join(',');
    case 'live-assessment':
      return view.snapshot.assessment.items.map(({ id }) => id).join(',');
    case 'live-icebreaker':
      return view.snapshot.icebreaker.prompt ?? '';
    default:
      return '';
  }
}

/** How many items the room currently shows for `kind`. */
export function liveActivityItemCount(
  view: LiveActivitiesView,
  kind: MeetActivityKind
): number | null {
  switch (kind) {
    case 'live-flashcards':
      return view.snapshot.flashcards.cards.length;
    case 'live-assessment':
      return view.snapshot.assessment.items.length;
    case 'live-game':
      return view.host ? view.host.game.rounds.length : null;
    default:
      return null;
  }
}
