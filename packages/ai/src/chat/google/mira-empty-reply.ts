import type { smoothStream } from 'ai';
import { miraImmediateFirstTextTransform } from './mira-first-token-stream';

type StreamTransform = ReturnType<typeof smoothStream>;
type StreamChunk = { type: string; text?: string; toolName?: string };

export const MIRA_EMPTY_REPLY_MESSAGE =
  'Mira could not produce a reply. Please try again.';

export class MiraEmptyReplyError extends Error {
  constructor() {
    super(MIRA_EMPTY_REPLY_MESSAGE);
  }
}

/** Tools whose successful result is itself the visible reply. */
const PRESENTING_TOOLS = new Set(['render_ui', 'show_workspace_artifact']);

/**
 * Whether saved assistant message parts show the user a reply: non-blank text,
 * a generated file, or a presenting tool's result. Reasoning, sources and
 * other tool calls alone are not a reply.
 */
export function hasVisibleAssistantReply(
  parts: ReadonlyArray<Readonly<Record<string, unknown>>>
): boolean {
  return parts.some(
    (part) =>
      (part.type === 'text' &&
        typeof part.text === 'string' &&
        part.text.trim().length > 0) ||
      part.type === 'file' ||
      (part.type === 'dynamic-tool' &&
        part.state === 'output-available' &&
        PRESENTING_TOOLS.has(String(part.toolName)))
  );
}

/**
 * Ends a turn that produced no visible reply with an explicit error event, so
 * clients show a retryable failure instead of an empty assistant message. A
 * presenting tool's result, a pending tool approval or an abort is a complete
 * turn without text.
 */
export function miraEmptyReplyErrorTransform(): StreamTransform {
  return () => {
    let replied = false;
    return new TransformStream<StreamChunk, StreamChunk>({
      transform(chunk, controller) {
        if (
          (chunk.type === 'text-delta' && chunk.text?.trim()) ||
          (chunk.type === 'tool-result' &&
            PRESENTING_TOOLS.has(chunk.toolName ?? '')) ||
          chunk.type === 'tool-approval-request' ||
          chunk.type === 'abort'
        ) {
          replied = true;
        }
        if (chunk.type === 'finish' && !replied) {
          controller.enqueue({
            type: 'error',
            error: new MiraEmptyReplyError(),
          } as StreamChunk);
        }
        controller.enqueue(chunk);
      },
    }) as ReturnType<StreamTransform>;
  };
}

/** Stream transforms for every chat reply: fast first text, no silent ends. */
export function miraReplyTransforms(): StreamTransform[] {
  return [miraImmediateFirstTextTransform(), miraEmptyReplyErrorTransform()];
}
