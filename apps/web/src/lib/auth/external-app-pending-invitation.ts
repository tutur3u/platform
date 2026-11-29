import { createAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import type { MfaSessionProof } from '@tuturuuu/utils/required-mfa-policy';
import { type NextRequest, NextResponse } from 'next/server';
import { BASE_URL } from '@/constants/common';
import {
  INVITATION_ACTION_SCOPE,
  INVITATION_ACTION_TOKEN_TTL_SECONDS,
  invitationWorkspaceScope,
} from '@/lib/app-coordination/invitation-action-token';
import type { WorkspaceInvitationRecord } from '@/lib/workspace-invitations/status';

function buildInvitationUrl(request: NextRequest, workspaceId: string) {
  const path = `/${encodeURIComponent(workspaceId)}`;

  for (const baseUrl of [BASE_URL, request.nextUrl.origin]) {
    try {
      return new URL(path, baseUrl).toString();
    } catch {}
  }

  return path;
}

function toSafeInvitation(
  invitation: WorkspaceInvitationRecord | undefined,
  workspaceId: string
) {
  if (!invitation) {
    return {
      createdAt: null,
      role: null,
      source: null,
      workspaceHandle: null,
      workspaceId,
      workspaceName: null,
    };
  }

  return {
    createdAt: invitation.createdAt,
    role: invitation.type,
    source: invitation.source,
    workspaceHandle: invitation.workspace.handle,
    workspaceId: invitation.workspace.id,
    workspaceName: invitation.workspace.name,
  };
}

function createInvitationActionToken({
  email,
  mfa,
  targetApp,
  userId,
  workspaceId,
}: {
  email: string | null;
  mfa: MfaSessionProof | null;
  targetApp: string;
  userId: string;
  workspaceId: string;
}) {
  return createAppCoordinationToken({
    email,
    mfa: mfa ?? undefined,
    expiresInSeconds: INVITATION_ACTION_TOKEN_TTL_SECONDS,
    originApp: 'web',
    scopes: [INVITATION_ACTION_SCOPE, invitationWorkspaceScope(workspaceId)],
    targetApp,
    userId,
  });
}

export function createPendingInvitationResponse({
  authEmail,
  mfa,
  error,
  invitation,
  request,
  status,
  targetApp,
  userId,
  workspaceId,
}: {
  authEmail: string | null;
  mfa: MfaSessionProof | null;
  error: string;
  invitation?: WorkspaceInvitationRecord;
  request: NextRequest;
  status: 403 | 500;
  targetApp: string;
  userId: string;
  workspaceId: string;
}) {
  const invitationActionToken = createInvitationActionToken({
    email: authEmail,
    mfa,
    targetApp,
    userId,
    workspaceId,
  });

  return NextResponse.json(
    {
      code: 'PENDING_WORKSPACE_INVITE',
      error,
      invitation: toSafeInvitation(invitation, workspaceId),
      invitationActionToken: invitationActionToken.token,
      invitationUrl: buildInvitationUrl(request, workspaceId),
      workspaceId,
    },
    { status }
  );
}
