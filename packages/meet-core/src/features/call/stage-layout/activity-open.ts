import type { MeetActivityPlacement } from '@tuturuuu/realtime/meet';

export type ActivityOpenPlacement = MeetActivityPlacement;
export type ActivityPlacementPreference = ActivityOpenPlacement | null;

/**
 * Coordinated input shape shared with Lane L7 (Follow & Summon) so local
 * activity launches and room summons pass the exact same placement choice.
 */
export interface OpenActivityInput {
  /** Stage activity id (e.g. `board`, `programming`, `document`, `tool:polls`). */
  id: string;
  /** Show only this activity (`only`) or open alongside existing ones (`alongside`). */
  placement: ActivityOpenPlacement;
  /** Bypass follow-mode stage lock (used by summons and host-forced launches). */
  force?: boolean;
}

export interface StageOpenTarget {
  open: (
    id: string,
    options?: {
      placement?: 'auto' | 'tab' | ActivityOpenPlacement;
      force?: boolean;
    }
  ) => void;
}

/**
 * Typed helper for opening a stage activity with an explicit `only` or
 * `alongside` placement. Lane L7 (Follow & Summon) and local callers share
 * this contract.
 */
export function openActivity(
  stage: StageOpenTarget,
  input: OpenActivityInput
): void {
  stage.open(input.id, { placement: input.placement, force: input.force });
}

const placementStorageKey = (accountId: string, meetingId: string) =>
  `meet:activity-placement:v1:${accountId}:${meetingId}`;

/** Reads the user's remembered placement choice for this meeting session. */
export function readActivityPlacementPreference(
  accountId: string,
  meetingId: string
): ActivityPlacementPreference {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(
      placementStorageKey(accountId, meetingId)
    );
    return raw === 'only' || raw === 'alongside' ? raw : null;
  } catch {
    return null;
  }
}

/** Saves or clears (`null` = ask every time) the user's session placement choice. */
export function writeActivityPlacementPreference(
  accountId: string,
  meetingId: string,
  preference: ActivityPlacementPreference
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = placementStorageKey(accountId, meetingId);
    if (preference === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, preference);
  } catch {
    // Keep the choice in memory when sessionStorage is unavailable.
  }
}

export type ActivityOpenDecision =
  | { kind: 'focus' }
  | { kind: 'open'; placement: ActivityOpenPlacement }
  | { kind: 'prompt' };

/**
 * Decides what happens when a user opens `targetId`:
 * - Already open -> focus it without prompting.
 * - No other activities open -> open immediately (`alongside`).
 * - Other activities open + remembered session choice -> apply that choice.
 * - Other activities open + no remembered choice -> prompt the user.
 */
export function resolveActivityOpenAction({
  targetId,
  openIds,
  rememberedPlacement,
}: {
  targetId: string;
  openIds: readonly string[];
  rememberedPlacement: ActivityPlacementPreference;
}): ActivityOpenDecision {
  if (openIds.includes(targetId)) return { kind: 'focus' };
  if (openIds.length === 0) return { kind: 'open', placement: 'alongside' };
  if (rememberedPlacement)
    return { kind: 'open', placement: rememberedPlacement };
  return { kind: 'prompt' };
}
