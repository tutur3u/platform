import { legacyGoogleApiKey } from '../../routing/legacy-provider';
import { legacyAiProviderRefusal } from '../../routing/legacy-provider-policy';
import { vertex } from '@ai-sdk/google-vertex/edge';
import {
  getCurrentUserAIWhitelistStatus,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { createClient } from '@tuturuuu/supabase/next/server';
import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import { Output, streamText } from 'ai';
import { NextResponse } from 'next/server';
import { authorizeAiWorkspace } from '../../chat/google/route-auth';
import { withAiMemory } from '../../memory';
import { yearPlanSchema } from '../types';

const MAX_REQUEST_LENGTH = 50_000;

interface PlanRequest {
  wsId: string;
  goals: string[];
  planDuration: number;
  skillLevel: string;
  availability: number;
  learningStyle?: string;
  preferredSchedule?: {
    weekdays?: boolean;
    weekends?: boolean;
    timeOfDay?: 'morning' | 'afternoon' | 'evening';
  };
  focusAreas?: string[];
  existingSkills?: string[];
  dependencies?: string[];
  milestoneFrequency?: 'weekly' | 'monthly' | 'quarterly';
}

export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > MAX_REQUEST_LENGTH) {
      return new Response('Request is too large', { status: 413 });
    }

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return new Response('Invalid request body', { status: 400 });
    }

    // Input validation
    if (!body || typeof body !== 'object') {
      return new Response('Invalid request body', { status: 400 });
    }

    const {
      wsId,
      goals,
      planDuration,
      skillLevel,
      availability,
      learningStyle = 'balanced',
      preferredSchedule = {
        weekdays: true,
        weekends: false,
        timeOfDay: 'morning',
      },
      focusAreas = [],
      existingSkills = [],
      dependencies = [],
      milestoneFrequency = 'monthly',
    } = body as PlanRequest;

    if (
      typeof wsId !== 'string' ||
      !Array.isArray(goals) ||
      !goals.every((goal) => typeof goal === 'string')
    ) {
      return new Response('Invalid request body', { status: 400 });
    }

    const providerRefusal = legacyAiProviderRefusal();
    if (providerRefusal) return providerRefusal;
    // eslint-disable-next-line no-undef
    const apiKey = legacyGoogleApiKey();

    if (!apiKey)
      return new Response('Service configuration error', { status: 500 });

    // Authorization
    const supabase = await createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) return new Response('Unauthorized', { status: 401 });

    const whitelisted = await getCurrentUserAIWhitelistStatus(
      withForwardedInternalApiAuth(req.headers)
    );

    if (!whitelisted.enabled)
      return new Response('Unauthorized', { status: 401 });

    const access = await authorizeAiWorkspace({
      request: req,
      supabase,
      userId: user.id,
      wsId,
    });
    if (!access.ok) return access.response;

    // Format goals and additional context
    const formattedGoals = goals
      .map((goal, i) => `${i + 1}. ${goal}`)
      .join('\n');

    const schedulePreference = `
      - Available: ${availability} hours/week
      - Schedule: ${preferredSchedule?.weekdays ? 'Weekdays' : ''} ${preferredSchedule?.weekends ? 'Weekends' : ''}
      - Preferred time: ${preferredSchedule?.timeOfDay || 'morning'}
    `;

    const skillContext = `
      - Current level: ${skillLevel || 'beginner'}
      - Learning style: ${learningStyle || 'balanced'}
      - Existing skills: ${existingSkills?.join(', ') || 'none'}
      - Focus areas: ${focusAreas?.join(', ') || 'none'}
      ${dependencies?.length ? `- Dependencies: ${dependencies.join(', ')}` : ''}
    `;

    try {
      const result = streamText({
        model: await withAiMemory({
          customId: `year-plan-${Date.now()}`,
          model: vertex('gemini-2.5-flash-lite'),
          product: 'education',
          source: 'year_plan',
          surface: 'year_plan',
          userId: user.id,
          wsId: access.wsId,
        }),
        maxOutputTokens: 8192,
        providerOptions: {
          vertex: {
            safetySettings: [
              { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
              {
                category: 'HARM_CATEGORY_HATE_SPEECH',
                threshold: 'BLOCK_NONE',
              },
              {
                category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT',
                threshold: 'BLOCK_NONE',
              },
              {
                category: 'HARM_CATEGORY_DANGEROUS_CONTENT',
                threshold: 'BLOCK_NONE',
              },
            ],
          },
        },
        prompt: `
          Create a detailed ${planDuration}-month learning and achievement plan.

          GOALS:
          ${formattedGoals}

          USER PROFILE:
          ${skillContext}

          SCHEDULE PREFERENCES:
          ${schedulePreference}

          PLANNING PREFERENCES:
          - Plan duration: ${planDuration} months
          - Milestone frequency: ${milestoneFrequency}

          REQUIREMENTS:
          1. Break down goals into achievable milestones and specific tasks
          2. Consider user's skill level and learning style
          3. Adapt task complexity progressively
          4. Account for dependencies between tasks
          5. Distribute tasks according to availability and schedule preferences
          6. Include specific success metrics for each milestone
          7. Provide actionable recommendations
          8. Consider potential obstacles and mitigation strategies
          9. Include stretch goals for faster progress
          10. Add learning resources and practice exercises
          11. Make sure the plan is realistic and achievable, with no duplicate tasks

          Format the response in a clear, hierarchical structure with quarters, months, and weeks as appropriate.

          Today's date: ${new Date().toISOString().split('T')[0]}
        `,
        output: Output.object({ schema: yearPlanSchema }),
        // Without this, the SDK prints the whole provider error.
        onError: ({ error }) => {
          console.error('Year plan stream failed', safeErrorFields(error));
        },
      });

      return result.toTextStreamResponse();
    } catch (error) {
      console.error('Error generating plan:', safeErrorFields(error));
      return new Response('Failed to generate plan', { status: 500 });
    }
  } catch (error) {
    console.error('Error in year plan API:', safeErrorFields(error));
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
