import { streamText, type ToolSet } from 'ai';
import { z } from 'zod';
import { createMeetSegmentRelease, isRatedMeetSegment } from './chat-segments';

const tokenCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const usageFrame = z.object({
  usageMetadata: z.object({
    promptTokenCount: tokenCount,
    candidatesTokenCount: tokenCount,
    thoughtsTokenCount: tokenCount.optional(),
    cachedContentTokenCount: tokenCount.optional(),
  }),
});

export type MeetChatProgress =
  | { type: 'token_delta'; delta: string }
  | { type: 'reasoning_summary'; summary: string }
  | {
      type: 'tool_step';
      name: string;
      status: 'running' | 'done' | 'error';
      label: string;
    };

export async function streamMeetChat(
  settings: Parameters<typeof streamText<ToolSet>>[0],
  options: {
    recordTiming?: (phase: string, elapsedMs: number) => void;
    onProgress?: (event: MeetChatProgress) => void;
    authorizeSegment?: () => Promise<void>;
    includeReasoning?: boolean;
    usageLimits?: { input: number; output: number };
    onCompletedUsage?: (
      snapshots: (Record<string, unknown> | undefined)[]
    ) => Promise<void>;
    onIncompleteUsage?: (metadata: Record<string, unknown> | undefined) => void;
  }
) {
  const started = performance.now();
  let firstToken = true;
  let emitted = 0;
  let summaryLength = 0;
  let rated = false;
  let firstVisible = true;
  const release =
    options.authorizeSegment &&
    createMeetSegmentRelease(
      options.authorizeSegment,
      (delta) => {
        if (firstVisible) {
          options.recordTiming?.(
            'first_visible_segment',
            performance.now() - started
          );
          firstVisible = false;
        }
        options.onProgress?.({ type: 'token_delta', delta });
      },
      settings.abortSignal
    );
  const response = streamText(settings);
  let incompleteUsage: z.infer<typeof usageFrame>['usageMetadata'] | undefined;
  const snapshots: (typeof incompleteUsage)[] = [];
  try {
    for await (const part of response.fullStream) {
      if (part.type === 'start-step') incompleteUsage = undefined;
      if (part.type === 'finish-step') {
        snapshots.push(incompleteUsage);
        incompleteUsage = undefined;
        await options.onCompletedUsage?.(snapshots);
      }
      if (part.type === 'raw') {
        rated = isRatedMeetSegment(part.rawValue);
        const frame = usageFrame.safeParse(part.rawValue);
        if (frame.success) {
          const next = frame.data.usageMetadata;
          const current = incompleteUsage;
          const max = 2_147_483_647;
          const withinBudget =
            next.promptTokenCount <=
              Math.min(max, options.usageLimits?.input ?? max) &&
            next.candidatesTokenCount + (next.thoughtsTokenCount ?? 0) <=
              Math.min(max, options.usageLimits?.output ?? max) &&
            (next.cachedContentTokenCount ?? 0) <= next.promptTokenCount;
          const nonRegressing =
            !current ||
            (next.promptTokenCount >= current.promptTokenCount &&
              next.candidatesTokenCount >= current.candidatesTokenCount &&
              (next.thoughtsTokenCount ?? 0) >=
                (current.thoughtsTokenCount ?? 0) &&
              (next.cachedContentTokenCount ?? 0) >=
                (current.cachedContentTokenCount ?? 0));
          if (withinBudget && nonRegressing) {
            incompleteUsage = next;
          }
        }
      }
      if (part.type === 'error') throw part.error;
      if (part.type === 'abort')
        throw new Error('Meeting AI generation aborted');
      if (part.type === 'text-delta') {
        if (firstToken && part.text) {
          options.recordTiming?.(
            'model_first_token',
            performance.now() - started
          );
          firstToken = false;
        }
        const delta = part.text.slice(0, Math.max(0, 16000 - emitted));
        if (delta) {
          emitted += delta.length;
          await release?.(delta, rated);
        }
      }
      if (options.includeReasoning && part.type === 'reasoning-delta') {
        const summary = part.text.slice(0, Math.max(0, 2000 - summaryLength));
        if (summary) {
          summaryLength += summary.length;
          options.onProgress?.({ type: 'reasoning_summary', summary });
        }
      }
    }
  } catch (error) {
    options.onIncompleteUsage?.(incompleteUsage);
    throw error;
  }
  return {
    content: await response.content,
    finishReason: await response.finishReason,
    responseMessages: await response.responseMessages,
    sources: await response.sources,
    steps: (await response.steps).map((step, index) => ({
      ...step,
      providerMetadata: {
        ...step.providerMetadata,
        google: {
          ...step.providerMetadata?.google,
          usageMetadata: snapshots[index] ?? null,
        },
      },
    })),
    text: await response.text,
    toolCalls: await response.toolCalls,
  };
}
