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
import { z } from 'zod';
import { resolveAuthenticatedSessionUser } from '@/lib/app-session-user';

interface Params {
  params: Promise<{
    wsId: string;
    taskId: string;
  }>;
}

/**
 * Generate and update embedding for a specific task
 * Requires GOOGLE_GENERATIVE_AI_API_KEY to be set
 */
export async function POST(request: Request, { params }: Params) {
  try {
    let supabase = await createClient(request);
    const { wsId: rawWsId, taskId } = await params;

    // Check authentication
    const {
      user,
      authError,
      supabase: sessionSupabase,
    } = await resolveAuthenticatedSessionUser(request);
    if (sessionSupabase) supabase = sessionSupabase;

    if (authError || !user) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const consentResponse = await enforceAiDataConsent(request, user.id);
    if (consentResponse) return consentResponse;

    const parsedTaskId = z.guid().safeParse(taskId);
    if (!parsedTaskId.success) {
      return NextResponse.json({ message: 'Invalid task ID' }, { status: 400 });
    }

    const wsId = await normalizeWorkspaceId(rawWsId, supabase);
    const membership = await verifyWorkspaceMembershipType({
      wsId: wsId,
      userId: user.id,
      supabase: supabase,
    });

    if (membership.error === 'membership_lookup_failed') {
      console.error(
        'Error verifying workspace membership for embedding generation:',
        membership.error
      );
      return NextResponse.json(
        { error: 'Failed to verify workspace membership' },
        { status: 500 }
      );
    }

    if (!membership.ok) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }

    const sbAdmin = await createAdminClient();

    // Fetch the task
    const { data: task, error: fetchError } = await sbAdmin
      .from('tasks')
      .select(
        `
        id,
        name,
        description,
        task_lists!inner(
          workspace_boards!inner(
            ws_id
          )
        )
      `
      )
      .eq('id', parsedTaskId.data)
      .eq('task_lists.workspace_boards.ws_id', wsId)
      .maybeSingle();

    if (fetchError) {
      console.error(
        'Error loading task for embedding generation:',
        safeErrorFields(fetchError)
      );
      return NextResponse.json(
        { message: 'Failed to load task' },
        { status: 500 }
      );
    }

    if (!task) {
      return NextResponse.json({ message: 'Task not found' }, { status: 404 });
    }

    // Create text content for embedding
    // Combine task name and description text (extract from JSONB if present)
    let descriptionText = '';
    if (task.description) {
      try {
        // Try to extract text from TipTap JSON structure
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

    const result = await createMeteredTextEmbedding({
      metadata: {
        operation: 'single_task_embedding_generation',
        taskId: task.id,
      },
      source: 'task_embedding',
      taskType: 'RETRIEVAL_DOCUMENT',
      userId: user.id,
      value: textForEmbedding,
      wsId,
    });

    if (!result.ok) {
      return NextResponse.json({
        message: 'Embedding generation skipped',
        reason: result.reason,
        taskId: parsedTaskId.data,
      });
    }

    if (result.embedding.length !== GEMINI_EMBEDDING_2_DIMENSIONS) {
      return NextResponse.json(
        { message: 'Invalid embedding shape', taskId: parsedTaskId.data },
        { status: 500 }
      );
    }

    // Update task with embedding
    const { data: updatedTask, error: updateError } = await sbAdmin
      .from('tasks')
      .update({ embedding: JSON.stringify(result.embedding) })
      .eq('id', task.id)
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error(
        'Error updating task embedding:',
        safeErrorFields(updateError)
      );
      return NextResponse.json(
        { message: 'Error updating embedding' },
        { status: 500 }
      );
    }

    if (!updatedTask) {
      return NextResponse.json({ message: 'Task not found' }, { status: 404 });
    }

    return NextResponse.json({
      message: 'Embedding generated successfully',
      taskId: parsedTaskId.data,
    });
  } catch (error) {
    console.error('Error generating embedding:', safeErrorFields(error));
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
