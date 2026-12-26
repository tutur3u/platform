import type {
  AssistantRichMessagePart,
  AssistantStreamPiece,
  AssistantStreamState,
} from './chatTypes';

const MAX_STREAM_PARTS = 200;
const MAX_PART_TEXT_LENGTH = 40_000;

export function createInitialAssistantStreamState(
  scopeKey: string,
  conversationId: string | null = null,
  requestId: string | null = null
): AssistantStreamState {
  return {
    scopeKey,
    conversationId,
    requestId,
    messageId: null,
    status: 'idle',
    parts: [],
    errorMessage: null,
    interrupted: false,
  };
}

function appendBounded(current: string, delta: string): string {
  if (delta.length === 0) return current;
  if (current.length >= MAX_PART_TEXT_LENGTH) return current;
  const remaining = MAX_PART_TEXT_LENGTH - current.length;
  return current + delta.slice(0, remaining);
}

function appendDeltaPart(
  parts: readonly AssistantRichMessagePart[],
  partType: 'text' | 'reasoning',
  blockId: string | null | undefined,
  delta: string
): readonly AssistantRichMessagePart[] {
  if (delta.length === 0) return parts;
  const resolvedBlockId = blockId ?? null;
  const last = parts[parts.length - 1];
  if (
    last &&
    last.type === partType &&
    (resolvedBlockId === null || (last.blockId ?? null) === resolvedBlockId)
  ) {
    const nextLast: AssistantRichMessagePart = {
      ...last,
      text: appendBounded(last.text ?? '', delta),
    };
    return [...parts.slice(0, -1), nextLast];
  }
  if (parts.length >= MAX_STREAM_PARTS) return parts;
  return [
    ...parts,
    {
      type: partType,
      text: appendBounded('', delta),
      blockId: resolvedBlockId,
    },
  ];
}

function upsertToolPart(
  parts: readonly AssistantRichMessagePart[],
  update: {
    readonly toolCallId?: string | null;
    readonly toolName?: string | null;
    readonly state: string;
    readonly input?: unknown;
    readonly output?: unknown;
  }
): readonly AssistantRichMessagePart[] {
  const callId = update.toolCallId ?? null;
  const existingIdx =
    callId !== null
      ? parts.findIndex(
          (p) => p.type === 'dynamic-tool' && p.toolCallId === callId
        )
      : -1;

  if (existingIdx >= 0) {
    const existing = parts[existingIdx]!;
    const merged: AssistantRichMessagePart = {
      ...existing,
      toolName: existing.toolName ?? update.toolName ?? null,
      state: update.state,
      input: update.input !== undefined ? update.input : existing.input,
      output: update.output !== undefined ? update.output : existing.output,
    };
    return [
      ...parts.slice(0, existingIdx),
      merged,
      ...parts.slice(existingIdx + 1),
    ];
  }

  if (parts.length >= MAX_STREAM_PARTS) return parts;
  return [
    ...parts,
    {
      type: 'dynamic-tool',
      toolCallId: callId,
      toolName: update.toolName ?? null,
      state: update.state,
      input: update.input,
      output: update.output,
    },
  ];
}

export function hasReadableStreamContent(
  parts: readonly AssistantRichMessagePart[]
): boolean {
  return parts.some(
    (part) =>
      (typeof part.text === 'string' && part.text.trim().length > 0) ||
      part.type === 'dynamic-tool' ||
      part.type === 'source-url' ||
      part.output !== undefined
  );
}

/**
 * Extracts concatenated readable text from streamed parts.
 */
export function getStreamReadableText(state: AssistantStreamState): string {
  return state.parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .join('\n\n')
    .trim();
}

/**
 * Applies one streamed piece to `state`:
 * - Strictly ignores late pieces belonging to another `scopeKey`, `conversationId`, or `requestId`.
 * - Preserves partial text/parts on `error` or `abort` and marks `interrupted: true`
 *   so the partial answer stays readable and tells the person it stopped halfway.
 * - Degrades unknown piece types safely without crashing.
 */
export function applyAssistantStreamPiece(
  state: AssistantStreamState,
  piece: AssistantStreamPiece
): AssistantStreamState {
  if (
    piece.scopeKey !== state.scopeKey ||
    piece.conversationId !== state.conversationId ||
    state.requestId === null ||
    piece.requestId !== state.requestId
  ) {
    return state;
  }

  if (
    state.status === 'done' ||
    state.status === 'error' ||
    state.status === 'interrupted'
  ) {
    return state;
  }

  switch (piece.type) {
    case 'start':
      return {
        ...state,
        status: 'streaming',
        messageId:
          'messageId' in piece && typeof piece.messageId === 'string'
            ? piece.messageId
            : state.messageId,
        errorMessage: null,
        interrupted: false,
      };

    case 'text-delta': {
      const delta =
        'delta' in piece && typeof piece.delta === 'string' ? piece.delta : '';
      const blockId =
        'id' in piece && typeof piece.id === 'string' ? piece.id : null;
      return {
        ...state,
        status: 'streaming',
        parts: appendDeltaPart(state.parts, 'text', blockId, delta),
      };
    }

    case 'reasoning-delta': {
      const delta =
        'delta' in piece && typeof piece.delta === 'string' ? piece.delta : '';
      const blockId =
        'id' in piece && typeof piece.id === 'string' ? piece.id : null;
      return {
        ...state,
        status: 'streaming',
        parts: appendDeltaPart(state.parts, 'reasoning', blockId, delta),
      };
    }

    case 'source-url': {
      if (state.parts.length >= MAX_STREAM_PARTS) return state;
      const url =
        'url' in piece && typeof piece.url === 'string' ? piece.url : null;
      const title =
        'title' in piece && typeof piece.title === 'string'
          ? piece.title
          : null;
      const sourceId =
        'sourceId' in piece && typeof piece.sourceId === 'string'
          ? piece.sourceId
          : null;
      if (!url) return state;
      return {
        ...state,
        status: 'streaming',
        parts: [...state.parts, { type: 'source-url', sourceId, url, title }],
      };
    }

    case 'tool-input-start':
      return {
        ...state,
        status: 'streaming',
        parts: upsertToolPart(state.parts, {
          toolCallId:
            'toolCallId' in piece && typeof piece.toolCallId === 'string'
              ? piece.toolCallId
              : null,
          toolName:
            'toolName' in piece && typeof piece.toolName === 'string'
              ? piece.toolName
              : null,
          state: 'input-streaming',
          input: {},
        }),
      };

    case 'tool-input-available':
      return {
        ...state,
        status: 'streaming',
        parts: upsertToolPart(state.parts, {
          toolCallId:
            'toolCallId' in piece && typeof piece.toolCallId === 'string'
              ? piece.toolCallId
              : null,
          toolName:
            'toolName' in piece && typeof piece.toolName === 'string'
              ? piece.toolName
              : null,
          state: 'input-available',
          input: 'input' in piece ? piece.input : undefined,
        }),
      };

    case 'tool-output-available':
      return {
        ...state,
        status: 'streaming',
        parts: upsertToolPart(state.parts, {
          toolCallId:
            'toolCallId' in piece && typeof piece.toolCallId === 'string'
              ? piece.toolCallId
              : null,
          toolName:
            'toolName' in piece && typeof piece.toolName === 'string'
              ? piece.toolName
              : null,
          state: 'output-available',
          output: 'output' in piece ? piece.output : undefined,
        }),
      };

    case 'step-start':
      if (state.parts.length >= MAX_STREAM_PARTS) return state;
      return {
        ...state,
        status: 'streaming',
        parts: [...state.parts, { type: 'step-start' }],
      };

    case 'abort': {
      const hasContent = hasReadableStreamContent(state.parts);
      return {
        ...state,
        status: hasContent ? 'interrupted' : 'idle',
        interrupted: hasContent,
      };
    }

    case 'error': {
      const hasContent = hasReadableStreamContent(state.parts);
      const errText =
        'errorText' in piece &&
        typeof piece.errorText === 'string' &&
        piece.errorText.trim().length > 0
          ? piece.errorText.trim()
          : null;
      return {
        ...state,
        status: hasContent ? 'interrupted' : 'error',
        errorMessage: errText,
        interrupted: hasContent,
      };
    }

    case 'done':
      return {
        ...state,
        status: 'done',
      };

    default: {
      // Unknown chunk kinds stay safe plain data and never crash.
      if (
        'payload' in piece &&
        piece.payload !== undefined &&
        state.parts.length < MAX_STREAM_PARTS
      ) {
        return {
          ...state,
          status: 'streaming',
          parts: [
            ...state.parts,
            {
              type: piece.type,
              output: piece.payload,
            },
          ],
        };
      }
      return state;
    }
  }
}
