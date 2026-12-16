import 'server-only';
import { z } from 'zod';
import { MeetCallAccessError } from '../../lib/call-access';
import {
  WORKSPACE_ITEM_ACTIVITY_KIND,
  WORKSPACE_ITEM_STORED_TITLE,
  WORKSPACE_ITEM_TITLE_MAX_LENGTH,
  type WorkspaceItemRef,
} from '../../lib/workspace-item';
import type { MeetActivityInstance } from '../activity-instances';
import * as iq from './item-queries';
import {
  isDocsHeld,
  workspaceItemRefusal,
  workspaceItemUnavailable,
} from './link';
import { presentInstancesForViewer } from './present';
import * as q from './queries';

export const WORKSPACE_ITEM_CREATABLE_APPS = [
  'docs',
  'sheets',
  'slides',
] as const;

export const workspaceItemCreateSchema = z
  .strictObject({
    app: z.enum(WORKSPACE_ITEM_CREATABLE_APPS),
    title: z.string().trim().min(1).max(WORKSPACE_ITEM_TITLE_MAX_LENGTH),
    visibility: z.enum(['workspace', 'restricted']).optional(),
  })
  .refine((input) => input.app !== 'docs' || input.visibility === undefined, {
    message: 'Docs visibility is controlled by workspace permissions',
  });

export type WorkspaceItemCreateInput = z.infer<
  typeof workspaceItemCreateSchema
>;

export interface CreateWorkspaceItemArgs {
  actorId: string;
  meetingWsId: string;
  canManage: boolean;
  input: WorkspaceItemCreateInput;
  store: (item: {
    title: string;
    externalResourceId: string;
    metadata: WorkspaceItemRef;
  }) => Promise<{ instance: MeetActivityInstance; createdBy: string | null }>;
  activate: (
    instanceId: string
  ) => Promise<{ instance: MeetActivityInstance; createdBy: string | null }>;
}

const ITEM_KIND_FOR = {
  docs: 'doc',
  sheets: 'sheet',
  slides: 'deck',
} as const;

const OFFICE_KIND_FOR = {
  sheets: 'sheet',
  slides: 'slides',
} as const;

/**
 * Creates a new Doc, Sheet or Slide deck inside the meeting's workspace under
 * the owning app's exact creation rules, then links and activates it as the
 * meeting's shared workspace item.
 *
 * Creating an item in a meeting never widens sharing: Docs inherits workspace
 * `manage_documents` access (`is_public = false`), and Sheets/Slides uses only
 * the creator's explicit `'workspace'` or `'restricted'` visibility (never
 * `'public'`).
 */
export async function createWorkspaceItem(
  args: CreateWorkspaceItemArgs
): Promise<{ instance: MeetActivityInstance }> {
  const { actorId, meetingWsId, canManage, input } = args;
  if (isDocsHeld(input)) throw workspaceItemUnavailable();
  if (!canManage) throw workspaceItemRefusal();

  try {
    const workspace = await q.readWorkspace(meetingWsId);
    if (!workspace || (workspace.personal && workspace.creatorId !== actorId)) {
      throw workspaceItemRefusal();
    }
    if (!(await q.isWorkspaceMember(meetingWsId, actorId))) {
      throw workspaceItemRefusal();
    }
    if (
      !(await q.hasWorkspacePermission(
        meetingWsId,
        actorId,
        'manage_documents'
      ))
    ) {
      throw workspaceItemRefusal();
    }

    let created: { id: string; title: string };
    let externalHrefEnabled = true;
    if (input.app === 'docs') {
      created = await iq.createDocument(meetingWsId, actorId, input.title);
    } else {
      const kind = OFFICE_KIND_FOR[input.app];
      if (!(await q.officeKindEnabled(meetingWsId, kind))) {
        throw workspaceItemUnavailable();
      }
      externalHrefEnabled = await q.standaloneOfficeKindEnabled(
        meetingWsId,
        kind
      );
      // Personal workspaces stay owner-only even when visibility is omitted.
      const visibility = workspace.personal
        ? 'restricted'
        : (input.visibility ?? 'workspace');
      created = await iq.createOfficeItem(
        meetingWsId,
        kind,
        actorId,
        input.title,
        visibility
      );
    }

    const ref: WorkspaceItemRef = {
      app: input.app,
      itemKind: ITEM_KIND_FOR[input.app],
      wsId: meetingWsId,
      itemId: created.id.toLowerCase(),
    };

    const stored = await args.store({
      title: WORKSPACE_ITEM_STORED_TITLE,
      externalResourceId: ref.itemId,
      metadata: ref,
    });
    if (stored.instance.activityKind !== WORKSPACE_ITEM_ACTIVITY_KIND) {
      throw workspaceItemUnavailable();
    }
    const activated = await args.activate(stored.instance.id);
    const [presented] = await presentInstancesForViewer(actorId, [activated], {
      known: new Map([
        [
          activated.instance.id,
          {
            title: created.title
              .trim()
              .slice(0, WORKSPACE_ITEM_TITLE_MAX_LENGTH),
            personal: workspace.personal,
            ...(externalHrefEnabled ? {} : { externalHrefEnabled: false }),
          },
        ],
      ]),
    });
    return { instance: presented as MeetActivityInstance };
  } catch (error) {
    if (error instanceof MeetCallAccessError) throw error;
    throw workspaceItemUnavailable();
  }
}
