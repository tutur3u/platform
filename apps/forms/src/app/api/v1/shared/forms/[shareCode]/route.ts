import {
  isTurnstileError,
  verifyTurnstileToken,
} from '@tuturuuu/cloudflare/turnstile/server';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { normalizeMarkdownToText } from '@/features/forms/content';
import {
  getAuthenticatedUserContext,
  maybeSendResponseCopyEmail,
  resolveResponseCopyLocale,
} from '@/features/forms/response-copy-email';
import {
  FORM_ACCESS_MODE_VALUES,
  formSubmitSchema,
} from '@/features/forms/schema';
import {
  describeAnswerRows,
  fetchFormDefinition,
  getPrivateFormsClient,
  serializeAnswerForStorage,
  validateSubmittedAnswers,
} from '@/features/forms/server';
import { commitSharedFormResponse } from '@/features/forms/server/commit-response';
import { describeCommitRejection } from '@/features/forms/server/commit-rejection';
import { runFormSubmissionActions } from '@/features/forms/server/submission-actions';
import { loadSharedFormSnapshot } from '@/features/forms/shared-form-loader';

async function loadSharedForm(shareCode: string) {
  const adminClient = await createAdminClient();
  const formsClient = getPrivateFormsClient(adminClient);
  const { data: shareLink } = await formsClient
    .from('form_share_links')
    .select('id, form_id, active')
    .eq('code', shareCode)
    .maybeSingle();

  if (!shareLink?.active) {
    return {
      adminClient,
      formsClient,
      shareLink: null,
      form: null,
      definition: null,
    };
  }

  const { data: form } = await formsClient
    .from('forms')
    .select('*')
    .eq('id', shareLink.form_id)
    .maybeSingle();

  const definition = form
    ? await fetchFormDefinition(adminClient, form.id)
    : null;

  return { adminClient, formsClient, shareLink, form, definition };
}

function isFormAcceptingResponses(form: {
  status: string;
  open_at: string | null;
  close_at: string | null;
}) {
  const now = Date.now();

  if (form.status !== 'published') {
    return false;
  }

  if (form.open_at && new Date(form.open_at).getTime() > now) {
    return false;
  }

  if (form.close_at && new Date(form.close_at).getTime() < now) {
    return false;
  }

  return true;
}

async function getResponderContext(
  request: NextRequest,
  accessMode: 'anonymous' | 'authenticated' | 'authenticated_email'
) {
  const { user: authenticatedUser, authenticatedEmail } =
    await getAuthenticatedUserContext(request);

  if (accessMode === 'anonymous') {
    return {
      authenticatedUser,
      authenticatedEmail,
      user: null,
      respondentEmail: null as string | null,
    };
  }

  if (!authenticatedUser) {
    throw new Error('Authentication required to access this form');
  }

  if (accessMode === 'authenticated') {
    return {
      authenticatedUser,
      authenticatedEmail,
      user: authenticatedUser,
      respondentEmail: null as string | null,
    };
  }

  return {
    authenticatedUser,
    authenticatedEmail,
    user: authenticatedUser,
    respondentEmail: authenticatedEmail,
  };
}

function resolveAccessMode(value: string) {
  return FORM_ACCESS_MODE_VALUES.includes(
    value as (typeof FORM_ACCESS_MODE_VALUES)[number]
  )
    ? (value as (typeof FORM_ACCESS_MODE_VALUES)[number])
    : 'anonymous';
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ shareCode: string }> }
) {
  // cacheComponents prerenders GET route handlers with no dynamic signal,
  // baking the response in at build time. Opt into request-time rendering.
  await connection();

  try {
    const { shareCode } = await params;
    const { status, data } = await loadSharedFormSnapshot(shareCode);

    if (status === 401) {
      return NextResponse.json(
        { error: 'Authentication required to access this form' },
        { status: 401 }
      );
    }

    if (status === 404) {
      return NextResponse.json({ error: 'Form not found' }, { status: 404 });
    }

    if (status === 410) {
      return NextResponse.json(
        { error: 'This form is not currently accepting responses' },
        { status: 410 }
      );
    }

    if (status !== 200 || !data) {
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500 }
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Internal server error';

    if (message.includes('Authentication required')) {
      return NextResponse.json({ error: message }, { status: 401 });
    }

    if (isTurnstileError(error)) {
      return NextResponse.json({ error: message }, { status: 400 });
    }

    if (message.includes('Too many response copy emails')) {
      return NextResponse.json({ error: message }, { status: 429 });
    }

    console.error('[forms] Failed to load a shared form', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ shareCode: string }> }
) {
  try {
    const { shareCode } = await params;
    const { adminClient, formsClient, shareLink, form, definition } =
      await loadSharedForm(shareCode);

    if (!shareLink || !form || !definition) {
      return NextResponse.json({ error: 'Form not found' }, { status: 404 });
    }

    if (!isFormAcceptingResponses(form)) {
      return NextResponse.json(
        { error: 'This form is not currently accepting responses' },
        { status: 410 }
      );
    }

    const parsed = formSubmitSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message ?? 'Invalid response payload',
        },
        { status: 400 }
      );
    }

    const responder = await getResponderContext(
      request,
      resolveAccessMode(form.access_mode)
    );
    const responseCopyRequested = parsed.data.sendResponseCopy === true;

    if (
      responseCopyRequested &&
      (!responder.authenticatedUser?.id || !responder.authenticatedEmail)
    ) {
      return NextResponse.json(
        {
          error:
            'Sign in with the email account that should receive the response copy',
        },
        { status: 401 }
      );
    }

    await verifyTurnstileToken(request, parsed.data.turnstileToken);
    const validation = validateSubmittedAnswers(
      definition,
      parsed.data.answers
    );

    if (!validation.valid) {
      const errorMessage =
        validation.missingRequired.length > 0
          ? `Missing required answers: ${validation.missingRequired.join(', ')}`
          : (validation.validationErrors[0] ?? 'Validation failed');
      return NextResponse.json(
        {
          error: errorMessage,
          validationErrors: validation.validationErrors,
          validationErrorsByQuestionId: validation.validationErrorsByQuestionId,
        },
        { status: 400 }
      );
    }

    const { data: session } = await formsClient
      .from('form_sessions')
      .select('id, submitted_at')
      .eq('id', parsed.data.sessionId)
      .eq('form_id', form.id)
      .maybeSingle();

    if (!session) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    }

    if (session.submitted_at) {
      return NextResponse.json(
        { error: 'This session has already been submitted' },
        { status: 409 }
      );
    }

    const questionMap = new Map(
      definition.sections.flatMap((section) =>
        section.questions.map((question) => [question.id, question] as const)
      )
    );
    const answerRows = Object.entries(parsed.data.answers)
      .filter(([, value]) => value != null && value !== '')
      .map(([questionId, value]) => {
        const question = questionMap.get(questionId);
        const serialized = serializeAnswerForStorage(value);
        return {
          question_id: question?.id ?? null,
          question_title:
            normalizeMarkdownToText(question?.title) || 'Untitled question',
          question_type: question?.type ?? 'short_text',
          answer_text: serialized.answer_text,
          answer_json: serialized.answer_json,
        };
      });

    const committed = await commitSharedFormResponse(adminClient, {
      form,
      shareLinkId: shareLink.id,
      sessionId: session.id,
      respondentUserId: responder.user?.id ?? null,
      respondentEmail: responder.respondentEmail,
      lastSectionId:
        definition.sections.at(-1)?.id ?? definition.sections[0]?.id ?? null,
      answers: answerRows,
    });

    if (committed.kind !== 'submitted' || committed.replayed) {
      const rejection = await describeCommitRejection(committed, {
        respondentUserId: responder.user?.id ?? null,
        onePerRespondent:
          definition.settings.oneResponsePerUser ||
          !definition.settings.allowMultipleSubmissions,
        hasResponse: async (respondentUserId) => {
          const { data, error } = await formsClient
            .from('form_responses')
            .select('id')
            .eq('form_id', form.id)
            .eq('respondent_user_id', respondentUserId)
            .limit(1)
            .maybeSingle();
          if (error) throw new Error(error.message);
          return Boolean(data);
        },
      });
      return NextResponse.json(
        { error: rejection.error },
        { status: rejection.status }
      );
    }

    const response = { id: committed.response_id };
    const describedAnswers = describeAnswerRows(definition, answerRows);
    const submittedAtIso = new Date(committed.submitted_at).toISOString();

    await runFormSubmissionActions({
      adminClient,
      request,
      form: {
        id: form.id,
        ws_id: form.ws_id,
        creator_id: form.creator_id ?? null,
        title: form.title,
      },
      definition,
      responseId: response.id,
      answerRows: describedAnswers,
      submittedAt: submittedAtIso,
      // Null unless the form collects emails. A signed-in respondent's account
      // email must never reach the team on a form that does not disclose it.
      respondentEmail: responder.respondentEmail,
    });

    let responseCopySentTo: string | null = null;
    let responseCopyStatus: 'sent' | 'rate_limited' | 'failed' | null = null;

    if (responseCopyRequested) {
      try {
        responseCopySentTo = await maybeSendResponseCopyEmail({
          adminClient,
          request,
          form: {
            id: form.id,
            title: form.title,
            ws_id: form.ws_id,
          },
          sessionId: session.id,
          responseId: response.id,
          responder,
          answerRows: describeAnswerRows(
            definition,
            answerRows,
            resolveResponseCopyLocale(request)
          ),
          submittedAt: submittedAtIso,
        });
        responseCopyStatus = responseCopySentTo ? 'sent' : 'failed';
      } catch (responseCopyError) {
        const responseCopyMessage =
          responseCopyError instanceof Error
            ? responseCopyError.message
            : 'Failed to send response copy';

        console.error('[forms] Response submitted but copy email failed', {
          formId: form.id,
          responseId: response.id,
          sessionId: session.id,
          userId: responder.authenticatedUser?.id ?? null,
          error: responseCopyMessage,
        });

        responseCopyStatus = responseCopyMessage.includes(
          'Too many response copy emails'
        )
          ? 'rate_limited'
          : 'failed';
      }
    }

    return NextResponse.json(
      {
        responseId: response.id,
        responseCopyRequested,
        responseCopyStatus,
        responseCopySentTo,
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Internal server error';

    if (message.includes('Authentication required')) {
      return NextResponse.json({ error: message }, { status: 401 });
    }

    if (isTurnstileError(error)) {
      return NextResponse.json({ error: message }, { status: 400 });
    }

    console.error('[forms] Failed to submit a shared form', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
