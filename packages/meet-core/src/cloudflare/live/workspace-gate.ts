import {
  passesMeetAiOperatorControls,
  type MeetAiGateEnv,
} from '@tuturuuu/realtime/meet';

/** Operator stop fence and signed-session shape. Current acceptance is read
 * by the private grant check before Live connects or forwards content. */
export function liveWorkspaceAllowed(
  env: MeetAiGateEnv,
  session:
    | {
        claims: {
          app?: string;
          billingWorkspaceId?: string;
          mode?: string;
          inputSource?: string;
          consentVersion?: string;
          consentRevision?: number;
          workspaceAuthority?: string;
        };
        identity: { workspaceId?: string | null };
      }
    | undefined
) {
  if (!env || !session) return false;
  const disabled = Reflect.get(env, 'MEET_AI_DISABLED');
  return (
    (disabled === 'false' || disabled === '0') &&
    passesMeetAiOperatorControls(session.identity.workspaceId, env) &&
    session.claims.mode === 'personal' &&
    session.claims.inputSource === 'private-microphone' &&
    !!session.identity.workspaceId &&
    (!session.claims.app ||
      session.claims.billingWorkspaceId === session.identity.workspaceId) &&
    !!session.claims.consentVersion &&
    Number.isSafeInteger(session.claims.consentRevision) &&
    (session.claims.consentRevision ?? 0) > 0 &&
    ['verified-personal', 'workspace-admin'].includes(
      session.claims.workspaceAuthority ?? ''
    )
  );
}
