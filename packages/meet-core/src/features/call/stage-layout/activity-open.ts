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
  /** How many activities the stage shows side by side at this width. */
  maxPanes?: number;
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

/**
 * This tab's latest choice per meeting, including an explicit `null` for Ask
 * every time. It wins over sessionStorage, which only restores the choice
 * after a reload and may refuse writes (quota, privacy mode).
 */
const placementMemory = new Map<string, ActivityPlacementPreference>();
const placementListeners = new Set<() => void>();

/** Calls `listener` whenever any surface saves a placement choice. */
export function subscribeActivityPlacementPreference(listener: () => void) {
  placementListeners.add(listener);
  return () => {
    placementListeners.delete(listener);
  };
}

/** Reads the user's remembered placement choice for this meeting session. */
export function readActivityPlacementPreference(
  accountId: string,
  meetingId: string
): ActivityPlacementPreference {
  if (typeof window === 'undefined') return null;
  const key = placementStorageKey(accountId, meetingId);
  if (placementMemory.has(key)) return placementMemory.get(key) ?? null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw === 'only' || raw === 'alongside' ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Saves or clears (`null` = ask every time) the user's session placement
 * choice, then tells every subscribed surface so the Activities overview and
 * Settings always show the same value.
 */
export function writeActivityPlacementPreference(
  accountId: string,
  meetingId: string,
  preference: ActivityPlacementPreference
): void {
  if (typeof window === 'undefined') return;
  const key = placementStorageKey(accountId, meetingId);
  placementMemory.set(key, preference);
  try {
    if (preference === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, preference);
  } catch {
    // The in-memory copy above keeps the choice for this tab.
  }
  for (const listener of placementListeners) listener();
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
  maxPanes,
}: {
  targetId: string;
  openIds: readonly string[];
  rememberedPlacement: ActivityPlacementPreference;
  /** Panes the stage fits; with one there is no "alongside" view to ask about. */
  maxPanes?: number;
}): ActivityOpenDecision {
  if (openIds.includes(targetId)) return { kind: 'focus' };
  if (openIds.length === 0) return { kind: 'open', placement: 'alongside' };
  if (rememberedPlacement)
    return { kind: 'open', placement: rememberedPlacement };
  // A one-pane stage (phones) shows the new activity either way; opening it
  // beside the others keeps them open for everyone a host launch reaches.
  if (maxPanes !== undefined && maxPanes <= 1)
    return { kind: 'open', placement: 'alongside' };
  return { kind: 'prompt' };
}
