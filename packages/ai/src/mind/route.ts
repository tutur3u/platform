import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  getPermissions,
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import { stepCountIs, streamText } from 'ai';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { enforceAiDataConsent } from '../chat/ai-data-consent';
import type { CreditSource as SharedCreditSource } from '../chat/credit-source';
import { mapToUIMessages } from '../chat/google/chat-request-schema';
import { createChatCreditStepGuard } from '../chat/google/chat-step-budget';
import { resolveChatReasoningSettings } from '../chat/google/reasoning-settings';
import {
  type AiRouteAuthResult,
  resolveAiRouteAuth,
} from '../chat/google/route-auth';
import {
  estimateProcessedMessagesInputTokens,
  performCreditPreflight,
} from '../chat/google/route-credits';
import { prepareProcessedMessages } from '../chat/google/route-message-preparation';
import {
  isGoogleModelId,
  normalizeStableModelId,
  toBareModelName,
} from '../credits/model-mapping';
import {
  PlanModelResolutionError,
  resolvePlanModel,
} from '../credits/resolve-plan-model';
import { withAiMemory } from '../memory';
import { aiRequestErrorMetadata } from '../request-error-metadata';
import {
  legacyGatewayModel,
  legacyGoogleModel,
} from '../routing/legacy-provider';
import { legacyAiProviderRefusal } from '../routing/legacy-provider-policy';
import { createMiraStreamTools } from '../tools/mira-tools';
import {
  buildCompactMindContext,
  buildMindSystemPrompt,
} from './context-prompt';
import {
  createMindCreditSettlement,
  createMindSseStreamConsumer,
  type MindStepLike,
  type MindUsage,
  sumMindStepUsage,
} from './credit-settlement';
import { createMindStreamTools, type MindToolCallbacks } from './tools';

type AuthOk = Extract<AiRouteAuthResult, { ok: true }>;

const MindChatBodySchema = z.object({
  boardId: z.guid().nullable().optional(),
  clientRunId: z.string().trim().min(1).max(120).optional(),
  creditSource: z.enum(['personal', 'workspace']).optional(),
  creditWsId: z.string().optional(),
  messages: z.array(z.unknown()).optional(),
  model: z.string().optional(),
  thinkingMode: z.enum(['fast', 'thinking']).optional(),
  threadId: z.guid().optional(),
  timezone: z.string().optional(),
  writeMode: z.enum(['direct', 'review']).optional(),
  wsId: z.string().min(1),
});

export type MindRouteCallbacks = MindToolCallbacks & {
  ensureThread(input: {
    boardId?: string | null;
    model?: string | null;
    threadId?: string | null;
    userId: string;
    writeMode: 'direct' | 'review';
    wsId: string;
  }): Promise<string>;
  persistMessage(input: {
    boardId?: string | null;
    content: string;
    metadata?: Record<string, unknown>;
    model?: string | null;
    role: 'assistant' | 'system' | 'tool' | 'user';
    threadId: string;
    toolCalls?: unknown[];
    toolResults?: unknown[];
    usage?: Record<string, unknown>;
    userId: string;
    wsId: string;
  }): Promise<void>;
  resolveAccess(input: {
    auth: AuthOk;
    request: NextRequest;
    wsId: string;
  }): Promise<{ ok: true; wsId: string } | { ok: false; response: Response }>;
  resolveAuth?: (
    request: NextRequest
  ) => Promise<AuthOk | { ok: false; response: Response }>;
};

function collectTextFromMessages(messages: ReturnType<typeof mapToUIMessages>) {
  const latest = [...messages]
    .reverse()
    .find((message) => message.role === 'user');
  if (!latest) return '';

  return latest.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .filter(Boolean)
    .join('\n\n');
}

export function createPOST(callbacks: MindRouteCallbacks) {
  return async function POST(request: NextRequest): Promise<Response> {
    const requestId = crypto.randomUUID();
    let parsedBody: z.infer<typeof MindChatBodySchema>;
    try {
      parsedBody = MindChatBodySchema.parse(await request.json());
    } catch (error) {
      return NextResponse.json(
        {
          error: 'Invalid Mind AI payload',
          issues: error instanceof z.ZodError ? error.issues : undefined,
        },
        { status: 400 }
      );
    }

    let releaseCreditReservation: (() => Promise<void>) | null = null;
    try {
      const auth = callbacks.resolveAuth
        ? await callbacks.resolveAuth(request)
        : await resolveAiRouteAuth(request);
      if (!auth.ok) return auth.response;
      const providerRefusal = legacyAiProviderRefusal();
      if (providerRefusal) return providerRefusal;
      const consentRefusal = await enforceAiDataConsent(request, auth.user.id);
      if (consentRefusal) return consentRefusal;
      const access = await callbacks.resolveAccess({
        auth,
        request,
        wsId: parsedBody.wsId,
      });
      if (!access.ok) return access.response;

      const sbAdmin = await createAdminClient();
      const requestedCreditSource: SharedCreditSource =
        parsedBody.creditSource ?? 'workspace';
      let requestedCreditWsId: string | undefined;
      try {
        requestedCreditWsId = parsedBody.creditWsId
          ? await normalizeWorkspaceId(
              parsedBody.creditWsId,
              auth.supabase,
              request
            )
          : undefined;
      } catch {
        return NextResponse.json(
          { error: 'Invalid credit workspace identifier' },
          { status: 422 }
        );
      }

      let billingWsId: string | null = access.wsId;
      if (requestedCreditSource === 'personal') {
        const { data: personalWorkspace, error: personalWorkspaceError } =
          await sbAdmin
            .from('workspaces')
            .select('id, workspace_members!inner(user_id)')
            .eq('personal', true)
            .eq('workspace_members.user_id', auth.user.id)
            .maybeSingle();

        if (personalWorkspaceError) {
          return NextResponse.json(
            { error: 'Internal error resolving personal workspace' },
            { status: 500 }
          );
        }

        if (!personalWorkspace?.id) {
          return NextResponse.json(
            {
              code: 'PERSONAL_WORKSPACE_NOT_FOUND',
              error: 'Personal workspace not found.',
            },
            { status: 403 }
          );
        }

        if (
          requestedCreditWsId &&
          requestedCreditWsId !== personalWorkspace.id
        ) {
          return NextResponse.json(
            {
              code: 'INVALID_CREDIT_SOURCE',
              error: 'Invalid credit workspace for personal credit source.',
            },
            { status: 403 }
          );
        }

        billingWsId = personalWorkspace.id;
      } else if (requestedCreditWsId) {
        if (requestedCreditWsId !== access.wsId) {
          const membership = await verifyWorkspaceMembershipType({
            requiredType: 'MEMBER',
            supabase: sbAdmin,
            userId: auth.user.id,
            wsId: requestedCreditWsId,
          });

          if (membership.error === 'membership_lookup_failed') {
            return NextResponse.json(
              { error: 'Internal server error' },
              { status: 500 }
            );
          }

          if (!membership.ok) {
            return NextResponse.json(
              {
                code: 'INVALID_CREDIT_SOURCE',
                error: 'Workspace access denied for selected credit workspace.',
              },
              { status: 403 }
            );
          }
        }

        billingWsId = requestedCreditWsId;
      }

      const writeMode = parsedBody.writeMode ?? 'review';
      let resolvedModelId: string;
      try {
        const resolvedPlanModel = await resolvePlanModel({
          capability: 'language',
          requestedModel: parsedBody.model
            ? normalizeStableModelId(parsedBody.model)
            : undefined,
          wsId: billingWsId,
        });
        resolvedModelId = normalizeStableModelId(resolvedPlanModel.modelId);
      } catch (error) {
        if (error instanceof PlanModelResolutionError) {
          const isNoAlloc = error.code === 'NO_ALLOCATION';
          return NextResponse.json(
            {
              code: error.code,
              error: isNoAlloc
                ? 'AI credits are not enabled for this workspace plan.'
                : 'Failed to resolve Mind AI model',
            },
            { status: isNoAlloc ? 503 : 500 }
          );
        }
        return NextResponse.json(
          { error: 'Failed to resolve Mind AI model' },
          { status: 500 }
        );
      }

      const messages = mapToUIMessages(parsedBody.messages as never);
      const useGoogleNativeModel = isGoogleModelId(resolvedModelId);
      const threadId = await callbacks.ensureThread({
        boardId: parsedBody.boardId ?? null,
        model: resolvedModelId,
        threadId: parsedBody.threadId ?? null,
        userId: auth.user.id,
        writeMode,
        wsId: access.wsId,
      });
      const preparedMessages = await prepareProcessedMessages(
        messages,
        access.wsId,
        threadId,
        request,
        { actorId: auth.user.id, attachYoutubeVideoInput: useGoogleNativeModel }
      );
      if ('error' in preparedMessages) return preparedMessages.error;

      const creditPreflight = await performCreditPreflight({
        estimatedInputTokens: estimateProcessedMessagesInputTokens(
          preparedMessages.processedMessages
        ),
        model: resolvedModelId,
        reserveCredits: true,
        reserveToolLoopAnswer: true,
        sbAdmin,
        userId: auth.user.id,
        wsId: billingWsId ?? access.wsId,
      });
      if ('error' in creditPreflight) return creditPreflight.error;

      const settlement = createMindCreditSettlement({
        budget: creditPreflight,
        chargeKey: parsedBody.clientRunId,
        modelId: resolvedModelId,
        sbAdmin,
        userId: auth.user.id,
        wsId: billingWsId ?? access.wsId,
      });
      releaseCreditReservation = settlement.release;

      const latestUserText = collectTextFromMessages(messages);
      if (latestUserText) {
        await callbacks.persistMessage({
          boardId: parsedBody.boardId ?? null,
          content: latestUserText,
          model: resolvedModelId,
          role: 'user',
          threadId,
          userId: auth.user.id,
          wsId: access.wsId,
        });
      }
      const reasoning = resolveChatReasoningSettings(
        resolvedModelId,
        parsedBody.thinkingMode ?? 'fast'
      );
      const compactContext = await buildCompactMindContext({
        boardId: parsedBody.boardId ?? null,
        callbacks,
        wsId: access.wsId,
      });
      const mindTools = createMindStreamTools(
        {
          boardId: parsedBody.boardId ?? null,
          threadId,
          userId: auth.user.id,
          writeMode,
          wsId: access.wsId,
        },
        callbacks
      );
      const permissions = await getPermissions({
        user: auth.user,
        wsId: access.wsId,
      });
      const userGroupStorageAccessCache = new Map<string, boolean>();
      const miraFileTools = createMiraStreamTools({
        authorizeWorkspaceTools: async (targetWsId) =>
          targetWsId === access.wsId,
        chatId: threadId,
        creditWsId: billingWsId ?? access.wsId,
        canReadUserGroupStorage: async ({ groupId, storagePath, wsId }) => {
          if (wsId !== access.wsId || storagePath.includes('..')) return false;
          if (!permissions || permissions.withoutPermission('view_user_groups'))
            return false;

          const expectedPrefix = `${access.wsId}/user-groups/${groupId}/`;
          if (!storagePath.startsWith(expectedPrefix)) {
            return false;
          }

          const cachedAccess = userGroupStorageAccessCache.get(groupId);
          if (cachedAccess !== undefined) {
            return cachedAccess;
          }

          const { data, error } = await sbAdmin
            .from('workspace_user_groups')
            .select('id')
            .eq('ws_id', access.wsId)
            .eq('id', groupId)
            .maybeSingle();
          const allowed = !error && Boolean(data);
          userGroupStorageAccessCache.set(groupId, allowed);
          return allowed;
        },
        requestId,
        supabase: sbAdmin as never,
        timezone: parsedBody.timezone,
        userId: auth.user.id,
        wsId: access.wsId,
      });
      const streamTools = {
        ...mindTools,
        ...(miraFileTools.convert_file_to_markdown
          ? { convert_file_to_markdown: miraFileTools.convert_file_to_markdown }
          : {}),
      };
      type PrepareStep = NonNullable<
        NonNullable<Parameters<typeof streamText>[0]>['prepareStep']
      >;
      const creditStepGuard = createChatCreditStepGuard(creditPreflight, {
        maxSteps: 8,
      });
      const selectMindStepTools = (stepNumber: number) => {
        if (stepNumber === 0) {
          return {
            activeTools: [
              'list_mindboards',
              'inspect_mind_structure',
              'get_mindboard_snapshot',
              'load_mind_neighborhood',
              'search_mind_nodes',
              'render_mind_ui',
              'convert_file_to_markdown',
            ],
          };
        }

        return {
          activeTools: [
            'list_mindboards',
            'inspect_mind_structure',
            'get_mindboard_snapshot',
            'load_mind_chunk',
            'load_mind_neighborhood',
            'search_mind_nodes',
            'propose_mind_patch',
            'render_mind_ui',
            'convert_file_to_markdown',
            ...(writeMode === 'direct' ? ['apply_mind_patch'] : []),
          ],
        };
      };
      const prepareStep: PrepareStep = ({ stepNumber, steps }) =>
        creditStepGuard.limitStep(steps, selectMindStepTools(stepNumber));
      const modelWithMemory = await withAiMemory({
        customId: threadId,
        model: useGoogleNativeModel
          ? legacyGoogleModel(toBareModelName(resolvedModelId))
          : legacyGatewayModel(resolvedModelId),
        product: 'mind',
        source: 'mind_chat',
        surface: 'mind_chat',
        userId: auth.user.id,
        wsId: access.wsId,
      });
      const telemetryRuntimeContext = {
        boardId: parsedBody.boardId ?? 'none',
        clientRunId: parsedBody.clientRunId ?? 'none',
        creditSource: requestedCreditSource,
        creditWsId: billingWsId ?? access.wsId,
        model: resolvedModelId,
        threadId,
        thinkingMode: parsedBody.thinkingMode ?? 'fast',
        writeMode,
        wsId: access.wsId,
      };

      const completedSteps: MindStepLike[] = [];
      const finalizeUnsettled = async () => {
        const usage = sumMindStepUsage(completedSteps);
        const hasUsage =
          usage.inputTokens > 0 ||
          usage.outputTokens > 0 ||
          usage.reasoningTokens > 0;
        if (hasUsage) {
          await settlement.settle(usage);
        } else {
          await settlement.release();
        }
      };

      const result = streamText({
        abortSignal: request.signal,
        runtimeContext: telemetryRuntimeContext,
        telemetry: {
          functionId: 'mind.ai.stream',
          isEnabled: true,
          includeRuntimeContext: {
            boardId: true,
            clientRunId: true,
            creditSource: true,
            creditWsId: true,
            model: true,
            threadId: true,
            thinkingMode: true,
            writeMode: true,
            wsId: true,
          },
        },
        maxRetries: 0,
        maxOutputTokens: creditPreflight.cappedMaxOutput ?? undefined,
        messages: preparedMessages.processedMessages,
        model: modelWithMemory,
        ...(useGoogleNativeModel && reasoning.thinkingConfig
          ? {
              reasoning: reasoning.effort,
              providerOptions: {
                google: {
                  thinkingConfig: reasoning.thinkingConfig,
                },
              },
            }
          : {}),
        stopWhen: [stepCountIs(8), creditStepGuard.stopWhen],
        system: buildMindSystemPrompt({
          boardId: parsedBody.boardId,
          compactContext,
          timezone: parsedBody.timezone,
          writeMode,
        }),
        prepareStep,
        timeout: {
          chunkMs: 20_000,
          stepMs: 45_000,
          totalMs: 120_000,
        },
        toolChoice: 'auto',
        tools: streamTools,
        onStepFinish: (step) => {
          completedSteps.push({ usage: step.usage });
        },
        onError: async ({ error }) => {
          console.error(
            'Mind AI streamText error:',
            aiRequestErrorMetadata(error, requestId)
          );
          await finalizeUnsettled().catch(() => undefined);
        },
        onAbort: async ({ steps }) => {
          await settlement.settle(sumMindStepUsage(steps));
        },
        onFinish: async (response) => {
          const toolCalls = response.steps?.flatMap(
            (step) => step.toolCalls ?? []
          );
          const toolResults = response.steps?.flatMap(
            (step) => step.toolResults ?? []
          );
          const usage: MindUsage = response.totalUsage ?? response.usage ?? {};
          const settledUsage = {
            inputTokens: usage.inputTokens ?? 0,
            outputTokens: usage.outputTokens ?? 0,
            reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
          };
          try {
            await callbacks.persistMessage({
              boardId: parsedBody.boardId ?? null,
              content: response.text || '',
              metadata: {
                clientRunId: parsedBody.clientRunId ?? null,
                finishReason: response.finishReason,
                threadId,
              },
              model: resolvedModelId,
              role: 'assistant',
              threadId,
              toolCalls,
              toolResults,
              usage: {
                ...settledUsage,
                totalTokens: usage.totalTokens ?? 0,
              },
              userId: auth.user.id,
              wsId: access.wsId,
            });
          } finally {
            await settlement.settle(settledUsage);
          }
        },
      });

      return result.toUIMessageStreamResponse({
        consumeSseStream: createMindSseStreamConsumer(finalizeUnsettled),
        onError: (error) => {
          console.error(
            'Mind AI stream error:',
            aiRequestErrorMetadata(error, requestId)
          );
          return 'Mind AI could not finish this request.';
        },
        sendReasoning: true,
        sendSources: true,
      });
    } catch {
      await releaseCreditReservation?.().catch(() => undefined);
      return NextResponse.json(
        { error: 'Mind AI could not start this request.' },
        { status: 500 }
      );
    }
  };
}
