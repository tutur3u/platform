import { JsonPayloadSchema } from '@tuturuuu/education-core/education/json-payload-schema';
import { setPrivateWorkspaceQuizAnswer } from '@tuturuuu/education-core/education/private-quiz-answers';
import { splitQuizAuthoring } from '@tuturuuu/education-core/education/quiz-answer-key';
import { revalidateQuizLinkedModulePaths } from '@tuturuuu/education-core/education/revalidate-quiz-paths';
import { requireTeachWorkspaceAccess } from '@tuturuuu/education-core/teach/api';
import type { Json } from '@tuturuuu/types';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { requireClassScope } from '@/lib/class-scope';

const RouteParamsSchema = z.object({
  quizId: z.guid(),
  wsId: z.string().min(1),
});

const QuizOptionSchema = z.object({
  id: z.guid().optional(),
  value: z.string().trim().min(1).max(500),
  is_correct: z.boolean(),
  explanation: z.string().trim().max(2000).nullable().optional(),
});
const QuizTypeSchema = z.enum([
  'true_false',
  'multiple_choice',
  'matching',
  'ordering',
  'paragraph',
]);

type QuizMutationData = {
  question: string;
  content?: Json;
  type?: z.infer<typeof QuizTypeSchema>;
};

const QuizUpdateSchema = z.object({
  question: z.string().trim().min(1).max(4000),
  quiz_options: z.array(QuizOptionSchema).optional(),
  type: QuizTypeSchema.optional(),
  content: JsonPayloadSchema.optional(),
  answer: JsonPayloadSchema.optional(),
});

export const PUT = withSessionAuth(
  async (
    request,
    context,
    params:
      | { wsId: string; quizId: string }
      | Promise<{ wsId: string; quizId: string }>
  ) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    const access = await requireTeachWorkspaceAccess({
      context,
      permission: 'update_user_groups',
      wsId: parsedParams.data.wsId,
    });
    if (access instanceof NextResponse) return access;

    const scopeFailure = await requireClassScope(context, access, {
      quizIds: [parsedParams.data.quizId],
    });
    if (scopeFailure) return scopeFailure;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { message: 'Invalid request body' },
        { status: 400 }
      );
    }

    const parsedBody = QuizUpdateSchema.safeParse(body);
    if (!parsedBody.success) {
      return NextResponse.json(
        { message: 'Invalid request body', errors: parsedBody.error.issues },
        { status: 400 }
      );
    }

    // Matching and ordering keys go to the private answer only.
    const authored = splitQuizAuthoring({
      answer: parsedBody.data.answer,
      content: parsedBody.data.content,
      quizId: parsedParams.data.quizId,
      type: parsedBody.data.type,
    });

    const updateData: QuizMutationData = { question: parsedBody.data.question };
    if (parsedBody.data.type !== undefined)
      updateData.type = parsedBody.data.type;
    if (authored.content !== undefined) updateData.content = authored.content;

    const { data, error } = await access.sbAdmin
      .from('workspace_quizzes')
      .update(updateData)
      .eq('id', parsedParams.data.quizId)
      .eq('ws_id', access.normalizedWsId)
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('Failed to update workspace quiz', {
        error,
        quizId: parsedParams.data.quizId,
        wsId: access.normalizedWsId,
      });
      return NextResponse.json(
        { message: 'Error updating workspace quiz' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json({ message: 'Quiz not found' }, { status: 404 });
    }

    await setPrivateWorkspaceQuizAnswer({
      answer: authored.answer,
      db: access.sbAdmin,
      quizId: parsedParams.data.quizId,
    });

    if (parsedBody.data.quiz_options !== undefined) {
      const { error: deleteOptionsError } = await access.sbAdmin
        .from('quiz_options')
        .delete()
        .eq('quiz_id', parsedParams.data.quizId);

      if (deleteOptionsError) {
        console.error('Failed to reset quiz options', {
          error: deleteOptionsError,
          quizId: parsedParams.data.quizId,
          wsId: access.normalizedWsId,
        });
        return NextResponse.json(
          { message: 'Error updating workspace quiz options' },
          { status: 500 }
        );
      }

      if (parsedBody.data.quiz_options.length > 0) {
        const { error: insertOptionsError } = await access.sbAdmin
          .from('quiz_options')
          .insert(
            parsedBody.data.quiz_options.map((option) => ({
              quiz_id: parsedParams.data.quizId,
              value: option.value,
              is_correct: option.is_correct,
              explanation: option.explanation ?? null,
            }))
          );

        if (insertOptionsError) {
          console.error('Failed to insert quiz options', {
            error: insertOptionsError,
            quizId: parsedParams.data.quizId,
            wsId: access.normalizedWsId,
          });
          return NextResponse.json(
            { message: 'Error updating workspace quiz options' },
            { status: 500 }
          );
        }
      }
    }

    await revalidateQuizLinkedModulePaths({
      db: access.sbAdmin,
      quizId: parsedParams.data.quizId,
      wsId: access.normalizedWsId,
    });

    return NextResponse.json({ message: 'success' });
  },
  {
    rateLimit: { windowMs: 60000, maxRequests: 60 },
    allowAppSessionAuth: { targetApp: 'teach' },
  }
);

export const DELETE = withSessionAuth(
  async (
    _request,
    context,
    params:
      | { wsId: string; quizId: string }
      | Promise<{ wsId: string; quizId: string }>
  ) => {
    const parsedParams = RouteParamsSchema.safeParse(await params);
    if (!parsedParams.success) {
      return NextResponse.json(
        { message: 'Invalid route params', errors: parsedParams.error.issues },
        { status: 400 }
      );
    }

    const access = await requireTeachWorkspaceAccess({
      context,
      permission: 'update_user_groups',
      wsId: parsedParams.data.wsId,
    });
    if (access instanceof NextResponse) return access;

    const scopeFailure = await requireClassScope(context, access, {
      quizIds: [parsedParams.data.quizId],
    });
    if (scopeFailure) return scopeFailure;

    await revalidateQuizLinkedModulePaths({
      db: access.sbAdmin,
      quizId: parsedParams.data.quizId,
      wsId: access.normalizedWsId,
    });

    const { data, error } = await access.sbAdmin
      .from('workspace_quizzes')
      .delete()
      .eq('id', parsedParams.data.quizId)
      .eq('ws_id', access.normalizedWsId)
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('Failed to delete workspace quiz', {
        error,
        quizId: parsedParams.data.quizId,
        wsId: access.normalizedWsId,
      });
      return NextResponse.json(
        { message: 'Error deleting workspace quiz' },
        { status: 500 }
      );
    }

    if (!data) {
      return NextResponse.json({ message: 'Quiz not found' }, { status: 404 });
    }

    return NextResponse.json({ message: 'success' });
  },
  {
    rateLimit: { windowMs: 60000, maxRequests: 60 },
    allowAppSessionAuth: { targetApp: 'teach' },
  }
);
