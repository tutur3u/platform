import type { GithubClaims } from './oidc';
import type { Artifact, AuditLink } from './types';
import * as v from './validate';

// Only the token's digest is kept, never the token. A workflow_run token names
// the main tip that started the run, so its published commit is known only when
// the publisher reports it as a `commit` artifact.
export async function auditLink(
  request: Request,
  claims: GithubClaims,
  artifact: Artifact | null,
  tokenCommit: string | null
): Promise<AuditLink> {
  const token = (request.headers.get('authorization') ?? '').slice(
    'Bearer '.length
  );
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token)
  );
  return {
    tokenSha256: Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join(''),
    publishedSha:
      artifact?.kind === 'commit'
        ? v.sha(artifact.id)
        : claims.event_name === 'workflow_run'
          ? null
          : tokenCommit,
    runId: Number(claims.run_id),
  };
}
