import { officeKindEnabled } from '@/lib/office/access';
import { officeWorkspaceRoute, requireOfficeAppKind } from '@/lib/office/http';
import { notFound, officeJson } from '@/lib/office/response';

/**
 * Admits a member to the Slides or Sheets app for one workspace. Missing
 * workspaces, non-members and a disabled kind all answer 404 so the editor
 * apps never render a workspace the API would refuse.
 */
export const GET = officeWorkspaceRoute(async (context) => {
  const kind = context.query.get('kind');
  if (kind !== 'slides' && kind !== 'sheet') notFound();
  requireOfficeAppKind(context, kind);
  if (!context.viewer.workspaceMember) notFound();
  if (!(await officeKindEnabled(context.wsId, kind))) notFound();
  return officeJson({
    ws_id: context.wsId,
    kind,
    can_create: context.viewer.canManageDocuments,
  });
});
