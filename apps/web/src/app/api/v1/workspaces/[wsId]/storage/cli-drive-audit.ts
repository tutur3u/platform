export type CliDriveAuditOperation =
  | 'session_issue'
  | 'upload_intent'
  | 'upload_finalized'
  | 'list'
  | 'stat';

export interface CliDriveAuditEvent {
  actorId: string | null;
  cliSessionId?: string | null;
  /** Client-supplied SHA-256 digest; not independently re-hashed by the server. */
  clientSha256?: string | null;
  op: CliDriveAuditOperation;
  outcome: 'allowed' | 'denied' | 'invalid' | 'error';
  path?: string | null;
  size?: number | null;
  wsId: string | null;
}

/**
 * Emits a structured native console audit record for CLI Drive operations.
 * Never include bearer tokens, refresh tokens, or signed storage URLs.
 */
export function logCliDriveAuditEvent(event: CliDriveAuditEvent) {
  console.info('[audit] drive.cli', {
    actorId: event.actorId,
    cliSessionId: event.cliSessionId ?? null,
    clientSha256: event.clientSha256 ?? null,
    op: event.op,
    outcome: event.outcome,
    path: event.path ?? null,
    size: event.size ?? null,
    targetApp: 'drive',
    wsId: event.wsId,
  });
}
