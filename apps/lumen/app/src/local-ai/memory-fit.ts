import { DEFAULT_CONTEXT } from './model-options';
import type { Machine } from './machine';

/** Fits with room to grow, only just fits, fits once some apps are closed, or needs more than this computer can give a model. */
export type MemoryFit = 'now' | 'tight' | 'close' | 'tooBig';

/** Memory seen in a test, which says more than an estimate. */
export interface Measured { context: number; loadBytes: number; peakBytes: number }

export interface MemoryNeed {
  /** Size of the model file, which is loaded whole. */
  sizeBytes: number;
  kind?: 'chat' | 'embedding';
  /** The context length asked for. Lumen's own default otherwise. */
  context?: number;
  maxContext?: number;
  /** Memory one token of context takes, when the server gives enough to work it out. */
  contextBytes?: number;
  measured?: Measured;
  /** The least it needs, when that is known to be more than the estimate. */
  leastBytes?: number;
}

export interface FitResult {
  fit: MemoryFit;
  /** Memory needed with `context` tokens, with the related-records model beside it. */
  bytes: number;
  context?: number;
}

/** Lumen loads a model with a shorter context, down to this one, when memory is short. */
export const SHORT_CONTEXT = 8_192;
/** What the runtime itself takes. */
const RUNTIME_BYTES = 500_000_000;
/**
 * Without the model's layer counts: a line through Llama 3.2 3B, 3.1 8B and 3.3 70B, whose
 * published shapes take 115, 131 and 328 kB a token at 2, 4.7 and 42 GB.
 */
const guessContextBytes = (sizeBytes: number) => 104_000 + 5_300 * (sizeBytes / 1e9);

export function memoryNeeded({ sizeBytes, kind, contextBytes, measured, leastBytes = 0 }: MemoryNeed, context: number) {
  if (measured?.context === context) return measured.loadBytes;
  // An embedding model reads one short text at a time and keeps nothing between them.
  const perToken = kind === 'embedding' ? 0 : contextBytes ?? guessContextBytes(sizeBytes);
  return Math.max(leastBytes, Math.round(sizeBytes + RUNTIME_BYTES + perToken * context));
}

/** LM Studio keeps earlier prompts in memory while it works, up to this much, and leaves it out of its own estimate. */
const PROMPT_CACHE_BYTES = 8 * 1024 ** 3;

/** The most a model takes while it works. In our tests that was 14 to 42% above what it took once loaded. */
export function memoryPeak(need: MemoryNeed, context: number) {
  if (need.measured?.context === context) return need.measured.peakBytes;
  return memoryNeeded(need, context) + (need.kind === 'embedding' ? 0 : Math.min(PROMPT_CACHE_BYTES, Math.round(need.sizeBytes * 0.4)));
}

/**
 * Whether a model likely fits. What this computer can give decides `tooBig`, and only what is free
 * now decides between the other two. An estimate: loading the model is the only real test.
 * `beside` is the related-records model that stays in memory too.
 */
export function memoryFit(need: MemoryNeed, machine: Pick<Machine, 'usableBytes' | 'freeBytes' | 'memoryBytes'>, beside = 0): FitResult {
  const free = machine.freeBytes ?? machine.memoryBytes / 2;
  if (need.kind === 'embedding') {
    const bytes = memoryNeeded(need, 0);
    return { fit: bytes > machine.usableBytes ? 'tooBig' : bytes <= free ? 'now' : 'close', bytes };
  }
  const wanted = Math.min(need.context ?? DEFAULT_CONTEXT, need.maxContext ?? Number.MAX_SAFE_INTEGER);
  const bytesAt = (context: number) => memoryNeeded(need, context) + beside;
  // The same lengths Lumen tries when it loads a model.
  const lengths = [wanted, 16_384, SHORT_CONTEXT].filter((length) => length <= wanted);
  const room = Math.min(free, machine.usableBytes);
  const now = lengths.find((length) => memoryPeak(need, length) + beside <= room);
  if (now) return { fit: 'now', bytes: bytesAt(now), context: now };
  const tight = lengths.find((length) => bytesAt(length) <= room);
  if (tight) return { fit: 'tight', bytes: bytesAt(tight), context: tight };
  const short = Math.min(SHORT_CONTEXT, wanted);
  return { fit: bytesAt(short) <= machine.usableBytes ? 'close' : 'tooBig', bytes: bytesAt(short), context: short };
}
