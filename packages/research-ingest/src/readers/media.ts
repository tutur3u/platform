import type { RecognitionInput } from '../recognition';
import { RecognitionStopped, type DocumentBudget } from '../recognizer';
import {
  IngestLimitError,
  PageBuilder,
  type Reader,
  type ReaderContext,
} from '../types';

/**
 * OCRs one page image into the builder's current page. Without a recognizer, or
 * once the fence or a budget stops recognition, the page is kept as pending.
 */
export async function recognizePage(
  builder: PageBuilder,
  context: ReaderContext,
  budget: DocumentBudget,
  image: RecognitionInput,
  warnings: string[]
): Promise<void> {
  const recognizer = context.recognizer;
  if (!recognizer?.configured('ocr')) {
    builder.setStatus('model-pending');
    if (!warnings.includes('ocr-not-configured'))
      warnings.push('ocr-not-configured');
    return;
  }
  try {
    const lines = await recognizer.ocr(image, budget);
    for (const line of lines) {
      if (
        !builder.add(line.text, 'ocr-line', {
          bbox: line.bbox,
          meta:
            line.confidence === undefined
              ? undefined
              : { confidence: line.confidence },
        })
      )
        break;
    }
  } catch (error) {
    if (error instanceof RecognitionStopped) {
      builder.setStatus('model-pending');
      const warning = `ocr-${error.reason}`;
      if (!warnings.includes(warning)) warnings.push(warning);
      return;
    }
    builder.setStatus('model-failed');
    if (!warnings.includes('ocr-failed')) warnings.push('ocr-failed');
  }
}

/** Images (scans, photos, handwriting): one OCR page through the allowlisted OCR model. */
export const readImage: Reader = async (bytes, context) => {
  if (bytes.length > context.limits.maxImageBytes)
    throw new IngestLimitError('maxImageBytes');
  const builder = new PageBuilder(context.fileId, context.limits);
  const warnings: string[] = [];
  builder.startPage('ocr');
  await recognizePage(
    builder,
    context,
    { modelPages: 0 },
    { bytes, mediaType: context.detected.mediaType, filename: context.name },
    warnings
  );
  return builder.finish([], warnings);
};

/** Audio: transcript segments with timestamps through the explicit allowlisted transcription model. */
export const readAudio: Reader = async (bytes, context) => {
  if (bytes.length > context.limits.maxAudioBytes)
    throw new IngestLimitError('maxAudioBytes');
  const builder = new PageBuilder(context.fileId, context.limits);
  const warnings: string[] = [];
  builder.startPage('transcript');
  const recognizer = context.recognizer;
  if (!recognizer?.configured('transcribe')) {
    builder.setStatus('model-pending');
    warnings.push('transcription-not-configured');
    return builder.finish([], warnings);
  }
  try {
    const segments = await recognizer.transcribe({
      bytes,
      mediaType: context.detected.mediaType,
      filename: context.name,
    });
    for (const segment of segments) {
      if (
        !builder.add(segment.text, 'transcript', {
          meta: {
            startSeconds: segment.startSeconds,
            endSeconds: segment.endSeconds,
          },
        })
      )
        break;
    }
  } catch (error) {
    builder.setStatus(
      error instanceof RecognitionStopped ? 'model-pending' : 'model-failed'
    );
    warnings.push(
      error instanceof RecognitionStopped
        ? `transcription-${error.reason}`
        : 'transcription-failed'
    );
  }
  return builder.finish([], warnings);
};
