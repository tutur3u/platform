import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';

type InitiativeActor = NonNullable<
  Parameters<typeof getPermissions>[0]['user']
>;

/** Members read initiatives; changing them takes `manage_projects`. */
export async function requireInitiativeManager(
  wsId: string,
  user: InitiativeActor
) {
  const permissions = await getPermissions({ user, wsId });
  if (permissions?.containsPermission('manage_projects')) return null;

  return NextResponse.json(
    { error: "You don't have permission to perform this operation" },
    { status: 403 }
  );
}
