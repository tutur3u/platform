import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { validate } from 'uuid';

interface UseTemplateRequest {
  boardName: string;
}

const TASK_BOARD_NAME_EXISTS_CODE = 'TASK_BOARD_NAME_EXISTS';
const TASK_BOARD_NAME_EXISTS_ERROR =
  'A task board with this name already exists';

function isUniqueViolation(error: unknown) {
  return (
    error !== null &&
    error !== undefined &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === '23505'
  );
}

function taskBoardNameExistsResponse() {
  return NextResponse.json(
    {
      code: TASK_BOARD_NAME_EXISTS_CODE,
      error: TASK_BOARD_NAME_EXISTS_ERROR,
    },
    { status: 409 }
  );
}

interface Params {
  params: Promise<{
    wsId: string;
    templateId: string;
  }>;
}

// Priority is an enum: 'low' | 'normal' | 'high' | 'critical'
type TaskPriority = 'low' | 'normal' | 'high' | 'critical' | null;
type ListStatus =
  | 'active'
  | 'closed'
  | 'documents'
  | 'done'
  | 'not_started'
  | 'review';
type EstimationType = 'exponential' | 'fibonacci' | 'linear' | 't-shirt';

const VALID_ESTIMATION_TYPES: EstimationType[] = [
  'exponential',
  'fibonacci',
  'linear',
  't-shirt',
];

function isValidEstimationType(type: string): type is EstimationType {
  return VALID_ESTIMATION_TYPES.includes(type as EstimationType);
}

interface TemplateTask {
  name: string;
  description: string | null;
  priority: TaskPriority;
  completed: boolean;
  start_date?: string | null;
  end_date?: string | null;
}

interface TemplateList {
  name: string;
  status: string;
  color: string | null;
  position: number | null;
  archived: boolean;
  tasks: TemplateTask[];
}

interface TemplateContent {
  lists: TemplateList[];
  labels: Array<{ name: string; color: string }>;
  settings: {
    estimation_type?: string | null;
    allow_zero_estimates?: boolean | null;
    extended_estimation?: boolean | null;
  };
}

// Valid list statuses for the database
const VALID_LIST_STATUSES: ListStatus[] = [
  'active',
  'closed',
  'documents',
  'done',
  'not_started',
  'review',
];

function isValidListStatus(status: string): status is ListStatus {
  return VALID_LIST_STATUSES.includes(status as ListStatus);
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { wsId: rawWsId, templateId } = await params;
    const body: UseTemplateRequest = await req.json();

    const { boardName } = body;

    if (!boardName || boardName.trim().length === 0) {
      return NextResponse.json(
        { error: 'Board name is required' },
        { status: 400 }
      );
    }

    const supabase = await createClient(req);
    const wsId = await normalizeWorkspaceId(rawWsId, supabase);

    if (!validate(wsId) || !validate(templateId)) {
      return NextResponse.json(
        { error: 'Invalid workspace ID or template ID' },
        { status: 400 }
      );
    }

    const sbAdmin = await createAdminClient();

    // Get authenticated user
    const { user, authError } = await resolveAuthenticatedSessionUser(supabase);

    if (authError || !user) {
      return NextResponse.json(
        { error: 'Please sign in to use templates' },
        { status: 401 }
      );
    }

    // Verify user has access to the target workspace
    const memberCheck = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (memberCheck.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!memberCheck.ok) {
      return NextResponse.json(
        { error: "You don't have access to this workspace" },
        { status: 403 }
      );
    }

    const permissions = await getPermissions({ wsId, request: req });
    if (!permissions?.containsPermission('manage_projects')) {
      return NextResponse.json(
        { error: "You don't have permission to create boards" },
        { status: 403 }
      );
    }

    // Fetch the template (RLS will handle access control via is_board_template_accessible)
    const { data: template, error: fetchError } = await supabase
      .from('board_templates')
      .select('id, name, content, visibility, ws_id, created_by')
      .eq('id', templateId)
      .single();

    if (fetchError || !template) {
      console.error('Failed to fetch template:', fetchError);
      return NextResponse.json(
        { error: 'Template not found or access denied' },
        { status: 404 }
      );
    }

    const content = template.content as unknown as TemplateContent;

    // Validate content structure
    if (!content?.lists) {
      return NextResponse.json(
        { error: 'Invalid template content' },
        { status: 400 }
      );
    }

    // Validate estimation type from template
    const rawEstimationType = content.settings?.estimation_type;
    const estimationType: EstimationType | null =
      rawEstimationType && isValidEstimationType(rawEstimationType)
        ? rawEstimationType
        : null;

    // Create the new board in the target workspace
    const { data: createdBoard, error: boardError } = await sbAdmin
      .from('workspace_boards')
      .insert({
        name: boardName.trim(),
        ws_id: wsId,
        creator_id: user.id,
        estimation_type: estimationType,
        allow_zero_estimates: content.settings?.allow_zero_estimates ?? true,
        extended_estimation: content.settings?.extended_estimation ?? false,
      })
      .select('id')
      .single();

    if (boardError || !createdBoard) {
      if (isUniqueViolation(boardError)) {
        return taskBoardNameExistsResponse();
      }

      console.error('Failed to create board:', boardError);
      return NextResponse.json(
        { error: 'Failed to create board' },
        { status: 500 }
      );
    }

    const newBoardId = createdBoard.id;

    // Delete any auto-created lists (some boards have default lists from triggers)
    const { error: deleteError } = await supabase
      .from('task_lists')
      .delete()
      .eq('board_id', newBoardId);

    if (deleteError) {
      console.warn(
        'Warning: Could not delete auto-created lists:',
        deleteError
      );
    }

    // Create workspace labels if they don't exist
    // Note: Labels are workspace-scoped, so we'll check for existing labels first
    let labelsCreatedCount = 0;
    if (content.labels && content.labels.length > 0) {
      // Get existing workspace labels
      const { data: existingLabels } = await supabase
        .from('workspace_task_labels')
        .select('name')
        .eq('ws_id', wsId);

      const existingLabelNames = new Set(
        (existingLabels || []).map((l) => l.name.toLowerCase())
      );

      // Only create labels that don't already exist
      const labelsToCreate = content.labels
        .filter((label) => !existingLabelNames.has(label.name.toLowerCase()))
        .map((label) => ({
          ws_id: wsId,
          name: label.name,
          color: label.color,
          creator_id: user.id,
        }));

      if (labelsToCreate.length > 0) {
        const { data: createdLabels, error: labelsError } = await supabase
          .from('workspace_task_labels')
          .insert(labelsToCreate)
          .select('id');

        if (labelsError) {
          console.warn('Warning: Could not create labels:', labelsError);
        } else {
          labelsCreatedCount = createdLabels?.length || 0;
        }
      }
    }

    // Create task lists
    let totalListsCreated = 0;
    let totalTasksCreated = 0;

    if (content.lists && content.lists.length > 0) {
      const listsToCreate = content.lists.map((list, index) => {
        const status: ListStatus = isValidListStatus(list.status)
          ? list.status
          : 'active';

        return {
          id: crypto.randomUUID(),
          name: list.name,
          board_id: newBoardId,
          creator_id: user.id,
          status,
          color: list.color,
          position: list.position ?? index,
          archived: list.archived || false,
          deleted: false,
        };
      });

      const { count: listCount, error: listsError } = await supabase
        .from('task_lists')
        .insert(listsToCreate, { count: 'exact' });
      if (listsError || listCount !== listsToCreate.length) {
        console.error('Template list insertion failed', {
          code: listsError?.code,
          expected: listsToCreate.length,
          inserted: listCount,
        });
        return NextResponse.json(
          {
            error: 'Board created, but some template lists could not be saved',
            boardId: newBoardId,
          },
          { status: 500 }
        );
      } else {
        totalListsCreated = listCount;
        const allTasksToCreate: Array<{
          name: string;
          description: string | null;
          list_id: string;
          priority: TaskPriority;
          start_date: string | null;
          end_date: string | null;
          completed: boolean;
          creator_id: string;
        }> = [];

        for (let i = 0; i < content.lists.length; i++) {
          const originalList = content.lists[i];
          if (!originalList?.tasks || originalList.tasks.length === 0) {
            continue;
          }

          const newListId = listsToCreate[i]?.id;
          if (!newListId)
            return NextResponse.json(
              { error: 'Missing template list', boardId: newBoardId },
              { status: 500 }
            );

          const tasksToCreate = originalList.tasks.map((task) => ({
            name: task.name,
            description: task.description || null,
            list_id: newListId,
            priority: task.priority || null,
            start_date: task.start_date || null,
            end_date: task.end_date || null,
            completed: task.completed || false,
            creator_id: user.id,
          }));

          allTasksToCreate.push(...tasksToCreate);
        }

        // Insert all tasks at once
        if (allTasksToCreate.length > 0) {
          const { count: taskCount, error: tasksError } = await supabase
            .from('tasks')
            .insert(allTasksToCreate, { count: 'exact' });
          if (tasksError || taskCount !== allTasksToCreate.length) {
            console.error('Template task insertion failed', {
              code: tasksError?.code,
              expected: allTasksToCreate.length,
              inserted: taskCount,
            });
            return NextResponse.json(
              {
                error:
                  'Board created, but some template tasks could not be saved',
                boardId: newBoardId,
              },
              { status: 500 }
            );
          }
          totalTasksCreated = taskCount;
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Board created from template successfully',
      board: {
        id: newBoardId,
        name: boardName.trim(),
      },
      stats: {
        listsCreated: totalListsCreated,
        tasksCreated: totalTasksCreated,
        labelsCreated: labelsCreatedCount,
      },
    });
  } catch (error) {
    console.error('Error using template:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
