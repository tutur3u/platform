import { PLATFORM_LANGUAGE_MODEL_NAME } from '@tuturuuu/utils/ai-model-defaults';
import { safeErrorFields } from '@/lib/mail/log-safety';
import { google } from '@ai-sdk/google';
import { enforceAiDataConsent } from '@tuturuuu/ai/chat/ai-data-consent';
import { authorizeAiWorkspace } from '@tuturuuu/ai/chat/google/route-auth';
import { withAiMemory } from '@tuturuuu/ai/memory';
import { attachSupabaseAuthUser } from '@tuturuuu/auth/app-session';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getVerifiedAuthUser,
  type SupabaseUser,
} from '@tuturuuu/supabase/next/user';
import { validateAiTempAuthRequest } from '@tuturuuu/utils/ai-temp-auth';
import { isVerifiedTuturuuuStaffSession } from '@tuturuuu/utils/email/staff-session';
import { generateObject } from 'ai';
import type { NextRequest } from 'next/server';
import { resolveMailRouteContext } from '@/lib/mail/auth';
import { emailDraftSchema } from './schema';

export async function POST(req: NextRequest) {
  try {
    const tempAuth = await validateAiTempAuthRequest(req);
    if (tempAuth.status === 'revoked') {
      return Response.json({ message: 'Unauthorized' }, { status: 401 });
    }

    const payload = await req.json();
    let wsId = payload.wsId;
    let user: SupabaseUser | null = null;
    if (tempAuth.status === 'valid') {
      user = tempAuth.context.user as SupabaseUser;
    } else {
      const auth = await resolveMailRouteContext(req, payload.wsId);
      if (!auth.ok) return auth.response;
      user = auth.context.user as SupabaseUser;
      wsId = auth.context.normalizedWsId;
    }

    if (!user) {
      return Response.json({ message: 'Unauthorized' }, { status: 401 });
    }

    if (!user.email) {
      return Response.json(
        { message: 'User email not found' },
        { status: 400 }
      );
    }

    const admin = await createAdminClient({ noCookie: true });
    user = await getVerifiedAuthUser(admin, user.id);
    if (!isVerifiedTuturuuuStaffSession(user, { allowXwf: true })) {
      return Response.json(
        {
          message: 'Only Tuturuuu emails are allowed',
        },
        { status: 403 }
      );
    }

    if (!user) return Response.json({ message: 'Forbidden' }, { status: 403 });

    const consentResponse = await enforceAiDataConsent(req, user.id);
    if (consentResponse) return consentResponse;

    if (tempAuth.status === 'valid') {
      const requestedWsId = wsId ?? tempAuth.context.wsId;
      if (typeof requestedWsId !== 'string')
        return Response.json(
          { message: 'Workspace is required' },
          { status: 400 }
        );
      const access = await authorizeAiWorkspace({
        request: req,
        supabase: attachSupabaseAuthUser(admin, user),
        membershipClient: admin,
        userId: user.id,
        wsId: requestedWsId,
      });
      if (!access.ok) return access.response;
      wsId = access.wsId;
    }

    const {
      context,
      recipients,
      purpose,
      tone,
      existingContent,
      revisionInstructions,
      userEmail,
      userDisplayName,
    } = payload;

    const isRevision = revisionInstructions && existingContent;

    const prompt = isRevision
      ? `Revise the following email based on the user's instructions:

Sender Information:
- Name: ${userDisplayName || 'Not specified'}
- Email: ${userEmail || 'Not specified'}

Original Email Content:
${existingContent}

Revision Instructions: ${revisionInstructions}

Please revise the email according to the instructions while maintaining:
- Professional and appropriate tone
- Clear and concise communication
- Proper structure with greeting and closing
- The specified tone: ${tone || 'professional'}
- Suitability for the intended recipients: ${recipients || 'Not specified'}
- Writing from the perspective of ${userDisplayName || 'the sender'}

Format the email content with proper paragraph breaks. Use double line breaks between main paragraphs and single line breaks within paragraphs (like in signatures). The content should be ready to be inserted into an email editor.

Generate the revised email with an appropriate subject line and well-crafted content.`
      : `Generate a professional email draft based on the following context:

Sender Information:
- Name: ${userDisplayName || 'Not specified'}
- Email: ${userEmail || 'Not specified'}

Context: ${context || 'No specific context provided'}
Recipients: ${recipients || 'Not specified'}
Purpose: ${purpose || 'General communication'}
Tone: ${tone || 'professional'}

Please create an email that is:
- Professional and appropriate for the given context
- Clear and concise
- Well-structured with proper greeting and closing
- Tailored to the specified tone
- Suitable for the intended recipients
- Written from the perspective of ${userDisplayName || 'the sender'}

Format the email content with proper paragraph breaks. Use double line breaks between main paragraphs and single line breaks within paragraphs (like in signatures). The content should be ready to be inserted into an email editor.

Generate the email with a compelling subject line and well-crafted content.`;

    const result = await generateObject({
      model: await withAiMemory({
        customId: `email-draft-${Date.now()}`,
        model: google(PLATFORM_LANGUAGE_MODEL_NAME),
        product: 'ai_chat',
        source: 'email_draft',
        surface: 'email_draft',
        userId: user.id,
        wsId,
      }),
      schema: emailDraftSchema,
      prompt,
    });

    return Response.json(result.object);
  } catch (error) {
    console.error('Error in email draft generation', {
      error: safeErrorFields(error),
    });

    // Handle specific auth errors
    if (error instanceof Error && error.message.includes('Unauthorized')) {
      return Response.json({ error: 'Authentication failed' }, { status: 401 });
    }

    return new Response(
      JSON.stringify({ error: 'Failed to generate email draft' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
