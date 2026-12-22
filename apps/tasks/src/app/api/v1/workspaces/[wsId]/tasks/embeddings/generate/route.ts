import { enforceAiDataConsent } from '@tuturuuu/ai/chat/ai-data-consent';
import {
  createMeteredTextEmbedding,
  GEMINI_EMBEDDING_2_DIMENSIONS,
} from '@tuturuuu/ai/embeddings/metered';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

/**
 * On-demand batch embedding generation for workspace tasks
 * Generates embeddings for all tasks without embeddings in the workspace
 */
export async function POST(request: Request, { params }: Params) {
  try {
    let supabase = await createClient();
    const { wsId: rawWsId } = await params;

    // Check authentication
    const { user, supabase: sessionSupabase } =
      await resolveAuthenticatedSessionUser(supabase);
    if (sessionSupabase) supabase = sessionSupabase;

    if (!user) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const consentResponse = await enforceAiDataConsent(request, user.id);
    if (consentResponse) return consentResponse;

    const wsId = await normalizeWorkspaceId(rawWsId, supabase);

    // Check workspace membership
    const membership = await verifyWorkspaceMembershipType({
      wsId,
      userId: user.id,
      supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      return NextResponse.json(
        { message: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }

    // Fetch tasks without embeddings for this workspace
    const sbAdmin = await createAdminClient();
    const { data: tasks, error: fetchError } = await sbAdmin
      .from('tasks')
      .select(
        `
        id,
        name,
        description,
        list_id,
        task_lists!inner(
          id,
          board_id,
          workspace_boards!inner(
            id,
            ws_id
          )
        )
      `
      )
      .is('embedding', null)
      .is('deleted_at', null)
      .eq('task_lists.workspace_boards.ws_id', wsId)
      .limit(200);

    if (fetchError) {
      console.error(
        'Error fetching tasks:',
        safeErrorFields(fetchError, { message: true })
      );
      return NextResponse.json(
        { message: 'Failed to fetch tasks' },
        { status: 500 }
      );
    }

    if (!tasks || tasks.length === 0) {
      return NextResponse.json({
        message: 'No tasks need embeddings',
        processed: 0,
        success: 0,
        failed: 0,
      });
    }

    const results = {
      success: 0,
      failed: 0,
      skipped: 0,
      errors: [] as { taskId: string; error: string }[],
    };

    // Process tasks
    for (const task of tasks) {
      try {
        // Extract text from description
        let descriptionText = '';
        if (task.description) {
          try {
            const descJson =
              typeof task.description === 'string'
                ? JSON.parse(task.description)
                : task.description;
            descriptionText = extractTextFromTipTap(descJson);
          } catch {
            descriptionText = String(task.description);
          }
        }

        const textForEmbedding = `${task.name}\n${descriptionText}`.trim();

        // Skip if no meaningful content
        if (!textForEmbedding) {
          results.failed++;
          results.errors.push({
            taskId: task.id,
            error: 'No content to embed',
          });
          continue;
        }

        const result = await createMeteredTextEmbedding({
          metadata: {
            operation: 'workspace_task_embedding_batch',
            taskId: task.id,
          },
          source: 'task_embedding',
          taskType: 'RETRIEVAL_DOCUMENT',
          userId: user.id,
          value: textForEmbedding,
          wsId,
        });

        if (!result.ok) {
          results.skipped++;
          results.errors.push({
            taskId: task.id,
            error: `Skipped: ${result.reason}`,
          });
          continue;
        }

        // Validate embedding shape before writing
        if (result.embedding.length !== GEMINI_EMBEDDING_2_DIMENSIONS) {
          results.failed++;
          results.errors.push({
            taskId: task.id,
            error: 'Invalid embedding shape',
          });
          continue;
        }

        // Update task with embedding (pgvector expects number[] not JSON string)
        const { error: updateError } = await sbAdmin
          .from('tasks')
          .update({ embedding: JSON.stringify(result.embedding) })
          .eq('id', task.id);

        if (updateError) {
          console.error('Error saving task embedding:', {
            taskId: task.id,
            ...safeErrorFields(updateError, { message: true }),
          });
          results.failed++;
          results.errors.push({
            taskId: task.id,
            error: 'Failed to save embedding',
          });
        } else {
          results.success++;
        }
      } catch (error) {
        console.error('Error generating task embedding:', {
          taskId: task.id,
          ...safeErrorFields(error),
        });
        results.failed++;
        results.errors.push({
          taskId: task.id,
          error: 'Failed to generate embedding',
        });
      }
    }

    return NextResponse.json({
      message: 'Batch embedding generation completed',
      processed: tasks.length,
      success: results.success,
      failed: results.failed,
      skipped: results.skipped,
      errors: results.errors.slice(0, 20), // Limit error messages
    });
  } catch (error) {
    console.error(
      'Error in batch embedding generation:',
      safeErrorFields(error, { message: true })
    );
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * Extract plain text from TipTap JSON content
 */
function extractTextFromTipTap(content: any): string {
  if (!content) return '';

  if (typeof content === 'string') return content;

  if (content.type === 'text') {
    return content.text || '';
  }

  if (Array.isArray(content)) {
    return content.map((node) => extractTextFromTipTap(node)).join(' ');
  }

  if (content.content && Array.isArray(content.content)) {
    return content.content
      .map((node: any) => extractTextFromTipTap(node))
      .join(' ');
  }

  return '';
}
