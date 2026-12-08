import { FolderOpen } from '@tuturuuu/icons';
import type { MeetToolDefinition } from '../tools/live-activities/meet-tool';
import { WorkspaceItemPanel } from './workspace-item-panel';

/**
 * The Workspace activity: a host shares a task or calendar item from the
 * meeting's workspace, and the room sees a card that opens it in its app.
 */
export const workspaceItemTool: MeetToolDefinition = {
  id: 'workspace-item',
  label: 'meet.call.workspace_items.title',
  icon: FolderOpen,
  Panel: WorkspaceItemPanel,
};
