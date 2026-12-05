import {
  isModelAllowed,
  PipelineInputError,
  type ModelCall,
  type ModelDescriptor,
  type SourceSpan,
} from '@tuturuuu/research-core';

export interface RecognizedLine {
  text: string;
  bbox?: SourceSpan['bbox'];
  confidence?: number;
}

export interface TranscriptSegment {
  text: string;
  startSeconds: number;
  endSeconds: number;
}

export interface RecognitionInput {
  bytes: Uint8Array;
  mediaType: string;
  filename: string;
}

/**
 * Model port for reading page images (OCR, including handwriting) and audio
 * (transcription). Implementations must enforce the project allowlist and the
 * pinned serving host on every call, like research-core's ModelRouter.
 */
export interface RecognitionRouter {
  ocr(call: ModelCall, image: RecognitionInput): Promise<RecognizedLine[]>;
  transcribe(
    call: ModelCall,
    audio: RecognitionInput
  ): Promise<TranscriptSegment[]>;
}

export type RecognitionPurpose = Extract<
  ModelDescriptor['purpose'],
  'ocr' | 'transcribe'
>;

export function authorizeRecognition(
  models: readonly ModelDescriptor[],
  call: ModelCall,
  purpose: RecognitionPurpose
): ModelDescriptor {
  const model = models.find(
    ({ id, host }) => id === call.modelId && host.id === call.hostId
  );
  if (!model || !isModelAllowed(call.policy, model, call.boundary, purpose)) {
    throw new PipelineInputError(
      'Research recognition model or host is not permitted'
    );
  }
  return model;
}

const maxLines = 2_000;
const maxLineUnits = 4_000;

/** Validates untrusted model output before it becomes source text. */
export function validateLines(value: unknown): RecognizedLine[] {
  if (!Array.isArray(value) || value.length > maxLines)
    throw new TypeError('Invalid OCR response');
  return value.map((entry: unknown) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof (entry as RecognizedLine).text !== 'string'
    ) {
      throw new TypeError('Invalid OCR line');
    }
    const line = entry as RecognizedLine;
    const bbox = line.bbox;
    const validBox =
      bbox &&
      [bbox.x, bbox.y, bbox.w, bbox.h].every(
        (part) =>
          typeof part === 'number' &&
          Number.isFinite(part) &&
          part >= 0 &&
          part <= 1
      );
    return {
      text: line.text.slice(0, maxLineUnits),
      ...(validBox
        ? { bbox: { x: bbox.x, y: bbox.y, w: bbox.w, h: bbox.h } }
        : {}),
      ...(typeof line.confidence === 'number' &&
      Number.isFinite(line.confidence)
        ? { confidence: line.confidence }
        : {}),
    };
  });
}

export function validateSegments(value: unknown): TranscriptSegment[] {
  if (!Array.isArray(value) || value.length > maxLines)
    throw new TypeError('Invalid transcription response');
  return value.map((entry: unknown) => {
    const segment = entry as TranscriptSegment;
    if (
      !segment ||
      typeof segment.text !== 'string' ||
      !Number.isFinite(segment.startSeconds) ||
      !Number.isFinite(segment.endSeconds)
    )
      throw new TypeError('Invalid transcription segment');
    return {
      text: segment.text.slice(0, maxLineUnits),
      startSeconds: segment.startSeconds,
      endSeconds: segment.endSeconds,
    };
  });
}

/** In-memory router for tests and local runs; applies the same deny-by-default checks. */
export class MemoryRecognitionRouter implements RecognitionRouter {
  readonly calls: {
    purpose: RecognitionPurpose;
    modelId: string;
    hostId: string;
    filename: string;
  }[] = [];

  constructor(
    private readonly models: readonly ModelDescriptor[],
    private readonly fixtures: {
      ocr?: (
        image: RecognitionInput
      ) => RecognizedLine[] | Promise<RecognizedLine[]>;
      transcribe?: (
        audio: RecognitionInput
      ) => TranscriptSegment[] | Promise<TranscriptSegment[]>;
    } = {}
  ) {}

  async ocr(
    call: ModelCall,
    image: RecognitionInput
  ): Promise<RecognizedLine[]> {
    const model = authorizeRecognition(this.models, call, 'ocr');
    this.calls.push({
      purpose: 'ocr',
      modelId: model.id,
      hostId: model.host.id,
      filename: image.filename,
    });
    return validateLines(await (this.fixtures.ocr?.(image) ?? []));
  }

  async transcribe(
    call: ModelCall,
    audio: RecognitionInput
  ): Promise<TranscriptSegment[]> {
    const model = authorizeRecognition(this.models, call, 'transcribe');
    this.calls.push({
      purpose: 'transcribe',
      modelId: model.id,
      hostId: model.host.id,
      filename: audio.filename,
    });
    return validateSegments(await (this.fixtures.transcribe?.(audio) ?? []));
  }
}
