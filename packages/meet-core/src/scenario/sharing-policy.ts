import type { ScenarioSessionMode } from './session';

/** Refusal code for turning notes sharing or the public preview on in a scenario session. */
export const MEET_SCENARIO_SHARING_REFUSED = 'MEET_SCENARIO_SHARING_REFUSED';

/**
 * What the room policy knows about a scenario session: its mode, `null` for an
 * ordinary meeting, or `'unknown'` when the lookup failed. Unknown is handled
 * like a dedicated room so an outage never turns sharing back on.
 */
export type ScenarioSharingScope = ScenarioSessionMode | 'unknown' | null;

export type ScenarioSharingSettings = {
  shareNotes?: boolean;
  shareNotesAfterMeeting?: boolean;
  publicLinkPreview?: boolean;
};

/** The room settings a scenario session keeps off. Writing them is always accepted. */
export const SCENARIO_SHARING_OFF = {
  shareNotes: false,
  shareNotesAfterMeeting: false,
  publicLinkPreview: false,
} as const satisfies Required<ScenarioSharingSettings>;

export class ScenarioSharingRefusedError extends Error {
  readonly status = 403;
  readonly code = MEET_SCENARIO_SHARING_REFUSED;
  constructor() {
    super('Sharing and public previews stay off in scenario sessions');
  }
}

export function enablesScenarioSharing(settings?: ScenarioSharingSettings) {
  return (
    settings?.shareNotes === true ||
    settings?.shareNotesAfterMeeting === true ||
    settings?.publicLinkPreview === true
  );
}

/**
 * Refuses a settings write that would turn notes sharing or the public preview
 * on while the meeting has a scenario session of either mode, or while the
 * session lookup is unavailable. Writes that turn them off always pass, so the
 * host can clear them in every mode.
 */
export function assertScenarioSharingChange(
  scope: ScenarioSharingScope,
  settings?: ScenarioSharingSettings
) {
  if (!enablesScenarioSharing(settings)) return;
  if (scope === 'unknown') throw new Error('meet_room_policy_unavailable');
  if (scope !== null) throw new ScenarioSharingRefusedError();
}

/** Scopes where only the meeting host reads notes, workspace admins included. */
export function hostOnlyNotes(scope: ScenarioSharingScope) {
  return scope === 'dedicated' || scope === 'unknown';
}

/**
 * The room policy a scenario session enforces, whatever the room stored before
 * the session existed. Committing the session row is what turns sharing and
 * the preview off, so they read as off from that transaction onward. Only the
 * host keeps notes access here; callers decide whether workspace admins may
 * still read through `hostOnlyNotes`.
 */
export function applyScenarioSharingPolicy<
  Policy extends { canReadNotes: boolean; settings?: ScenarioSharingSettings },
>(policy: Policy, scope: ScenarioSharingScope, isHost: boolean): Policy {
  if (scope === null) return policy;
  return {
    ...policy,
    canReadNotes: isHost ? policy.canReadNotes : false,
    ...(policy.settings
      ? { settings: { ...policy.settings, ...SCENARIO_SHARING_OFF } }
      : {}),
  };
}
