export type CliDriveAuditOperation =
  | 'issue_session'
  | 'upload'
  | 'list'
  | 'stat';

export interface CliDriveAuditEvent {
  actorId: string | null;
  cliSessionId?: string | null;
  op: CliDriveAuditOperation;
  outcome: 'allowed' | 'denied' | 'invalid' | 'error';
  path?: string | null;
  sha256?: string | null;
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
    op: event.op,
    outcome: event.outcome,
    path: event.path ?? null,
    sha256: event.sha256 ?? null,
    size: event.size ?? null,
    targetApp: 'drive',
    wsId: event.wsId,
  });
}
