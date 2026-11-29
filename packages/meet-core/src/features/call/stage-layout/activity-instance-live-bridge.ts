import type { MeetActivityKind } from '@tuturuuu/internal-api/meet-call';
import type { LiveActivityCommand } from '@tuturuuu/realtime/meet';
import { liveActivitiesRoom } from '../tools/live-activities/activities-store';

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
      return cards.length > 0 ? { cards } : null;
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
  clear = false
): LiveActivityCommand | null {
  switch (kind) {
    case 'live-flashcards': {
      if (clear) return { kind: 'flashcards.set', cards: [] };
      const cards = Array.isArray(metadata?.cards) ? metadata.cards : null;
      return cards
        ? ({
            kind: 'flashcards.set',
            cards: cards as Extract<
              LiveActivityCommand,
              { kind: 'flashcards.set' }
            >['cards'],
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

/** Applies a persisted snapshot (or fresh reset) to the room's live-activity store. */
export function applyLiveActivityInstanceToRoom(
  meetingId: string,
  kind: MeetActivityKind,
  metadata: Record<string, unknown> | undefined,
  options: { clear?: boolean; onlyIfEmpty?: boolean } = {}
): boolean {
  if (options.onlyIfEmpty && !isLiveActivityRoomEmpty(meetingId, kind))
    return false;
  const command = buildLiveActivityRestoreCommand(
    kind,
    metadata,
    Boolean(options.clear)
  );
  if (!command) return false;
  return liveActivitiesRoom(meetingId).send(command);
}
