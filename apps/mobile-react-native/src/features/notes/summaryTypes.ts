import {
  ASSISTANT_LOCAL_MODELS,
  type AssistantLocalModelSpec,
} from '../assistant/partsTypes';
import { buildNotePartScopeId } from './partsTypes';

export const NOTES_SUMMARY_MAX_INPUT_CHARS = 5000;
export const NOTES_SUMMARY_MAX_OUTPUT_CHARS = 8000;

/** Matches Flutter `NotesAiFailure` in `lib/features/notes/ai/notes_local_ai_cubit.dart`. */
export type NoteSummaryFailure =
  | 'missingModel'
  | 'unsupported'
  | 'input'
  | 'engine'
  | 'save';

export type NoteSummaryRunPhase =
  | 'idle'
  | 'preparing'
  | 'working'
  | 'stopped'
  | 'ready'
  | 'error';

export interface NoteSummaryInstalledModel {
  readonly id: string;
  readonly name?: string;
  readonly verified?: boolean;
}

export interface NoteSummaryRunState {
  readonly runId: string;
  readonly scopeKey: string;
  readonly noteId: string;
  readonly modelId: string;
  readonly phase: Exclude<NoteSummaryRunPhase, 'idle'>;
  /** Untrusted plain-text summary fragment or full text; never HTML. */
  readonly text?: string;
  readonly failure?: NoteSummaryFailure | null;
  /** Optional note revision when this host-driven run started. */
  readonly noteRevision?: number | string | null;
}

export interface NoteSummaryGenerateRequest {
  readonly runId: string;
  readonly scopeKey: string;
  readonly noteId: string;
  readonly modelId: string;
  readonly input: string;
  readonly noteRevision: number | string | null;
}

export interface NoteSummaryStreamSink {
  readonly setPhase: (phase: 'preparing' | 'working') => void;
  readonly pushChunk: (chunk: string) => void;
  readonly complete: (finalText?: string) => void;
  readonly fail: (failure: NoteSummaryFailure) => void;
}

export interface NoteSummaryStopRequest {
  readonly runId: string;
  readonly scopeKey: string;
  readonly noteId: string;
}

export interface NoteSummaryAppendRequest {
  readonly runId: string;
  readonly scopeKey: string;
  readonly noteId: string;
  /** Reviewed and optionally edited plain-text summary. */
  readonly summaryText: string;
  /** Existing typed note body preserved verbatim with summaryText appended below it. */
  readonly combinedBody: string;
  readonly startedRevision: number | string | null;
  readonly currentRevision: number | string | null;
  readonly noteChanged: boolean;
}

/**
 * Result of `onAppend`.
 * - `true`, `undefined`, or `{ ok: true }`: saved.
 * - `{ ok: false, nothingSaved: true }`: host knows for certain nothing was saved; retry is allowed.
 * - `false`, `{ ok: false }` (without `nothingSaved: true`), or a rejection: outcome unknown; retry stays blocked.
 */
export type NoteSummaryAppendResult =
  | boolean
  | void
  | { readonly ok: true }
  | { readonly ok: false; readonly nothingSaved?: boolean };

export interface NoteSummarySnapshot {
  readonly scopeKey: string;
  readonly noteId: string;
  readonly revision: number | string | null;
  readonly bodyFingerprint: string;
}

export function buildNoteSummaryScopeId(
  scopeKey: string,
  noteId?: string | null
): string {
  return buildNotePartScopeId(scopeKey, noteId);
}

export function createSummaryRunId(
  scopeKey: string,
  noteId: string,
  sequence: number
): string {
  return `${scopeKey}::${noteId}::run-${sequence}`;
}

export function isKnownLocalSummaryModel(
  modelId: string | null | undefined,
  catalog: readonly AssistantLocalModelSpec[] = ASSISTANT_LOCAL_MODELS
): boolean {
  if (!modelId) return false;
  return catalog.some((item) => item.id === modelId);
}

/**
 * Mirrors Flutter `NotesLocalAiCubit.installedModels`:
 * only catalog models that are verified on device are selectable, in catalog order.
 */
export function resolveVerifiedInstalledModels(
  installed: readonly NoteSummaryInstalledModel[] | null | undefined,
  catalog: readonly AssistantLocalModelSpec[] = ASSISTANT_LOCAL_MODELS
): readonly AssistantLocalModelSpec[] {
  if (!installed || installed.length === 0) return [];
  const verifiedIds = new Set<string>();
  for (const entry of installed) {
    if (!entry || typeof entry.id !== 'string' || entry.id.length === 0) {
      continue;
    }
    if (entry.verified === false) continue;
    verifiedIds.add(entry.id);
  }
  if (verifiedIds.size === 0) return [];
  return catalog.filter((spec) => verifiedIds.has(spec.id));
}

export function validateSummaryInput(
  rawText: string | null | undefined
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly failure: 'input' } {
  const text = (rawText ?? '').trim();
  if (text.length === 0 || text.length > NOTES_SUMMARY_MAX_INPUT_CHARS) {
    return { ok: false, failure: 'input' };
  }
  return { ok: true, text };
}

/**
 * Normalizes untrusted plain text while keeping markup/links inert as plain characters.
 * Strips NUL and non-printable control characters except newlines and tabs.
 */
export function normalizeUntrustedSummaryText(
  raw: string | null | undefined
): string {
  if (!raw) return '';
  const unified = raw.replace(/\r\n?/g, '\n');
  let output = '';
  for (let index = 0; index < unified.length; index += 1) {
    const code = unified.charCodeAt(index);
    const allowedControl = code === 9 || code === 10;
    const isControl = (code >= 0 && code < 32) || code === 127;
    if (!isControl || allowedControl) {
      output += unified[index];
    }
  }
  return output;
}

export function isSummaryOutputWithinLimit(text: string): boolean {
  return text.length <= NOTES_SUMMARY_MAX_OUTPUT_CHARS;
}

/**
 * Deterministic non-reversible fingerprint so note change detection never stores
 * or exposes note plaintext.
 */
export function computeNoteBodyFingerprint(
  body: string | null | undefined
): string {
  const source = body ?? '';
  let hashA = 0x811c9dc5;
  let hashB = 0x9e3779b1;
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    hashA ^= code;
    hashA = Math.imul(hashA, 0x01000193) >>> 0;
    hashB ^= code + (index & 0xff);
    hashB = Math.imul(hashB, 0x85ebca6b) >>> 0;
  }
  return `${source.length}:${hashA.toString(16)}:${hashB.toString(16)}`;
}

export function createNoteSummarySnapshot(params: {
  scopeKey: string;
  noteId: string;
  revision: number | string | null;
  noteText: string;
}): NoteSummarySnapshot {
  return {
    scopeKey: params.scopeKey,
    noteId: params.noteId,
    revision: params.revision,
    bodyFingerprint: computeNoteBodyFingerprint(params.noteText),
  };
}

export function hasNoteChangedSinceSnapshot(
  started: NoteSummarySnapshot | null,
  current: {
    scopeKey: string;
    noteId: string | null;
    revision: number | string | null;
    noteText: string;
  }
): boolean {
  if (!started || !current.noteId) return false;
  if (started.scopeKey !== current.scopeKey) return false;
  if (started.noteId !== current.noteId) return false;
  if (started.revision !== current.revision) return true;
  return (
    started.bodyFingerprint !== computeNoteBodyFingerprint(current.noteText)
  );
}

export function isMatchingSummaryRun(
  run: NoteSummaryRunState | null | undefined,
  params: {
    scopeKey: string;
    noteId: string | null;
    activeRunId: string | null;
    stoppedRunIds: ReadonlySet<string>;
    finishedRunIds: ReadonlySet<string>;
    hasLocallyInvalidated: boolean;
    hasStartedLocalRun: boolean;
  }
): run is NoteSummaryRunState {
  if (!run || !params.noteId || !run.runId) return false;
  if (run.scopeKey !== params.scopeKey) return false;
  if (run.noteId !== params.noteId) return false;
  if (params.stoppedRunIds.has(run.runId)) return false;
  if (params.finishedRunIds.has(run.runId)) return false;
  if (params.activeRunId !== null) {
    return run.runId === params.activeRunId;
  }
  if (params.hasLocallyInvalidated || params.hasStartedLocalRun) {
    return false;
  }
  return true;
}

/**
 * Appends reviewed summary plain text below existing typed text without replacing it.
 */
export function appendSummaryPreservingTyped(
  existingNoteBody: string | null | undefined,
  summaryText: string
): string {
  const existing = existingNoteBody ?? '';
  const addition = normalizeUntrustedSummaryText(summaryText).trim();
  if (!addition) return existing;
  if (existing.trim().length === 0) return addition;
  const separator = existing.endsWith('\n') ? '\n' : '\n\n';
  return `${existing}${separator}${addition}`;
}

export function isVerifiedSummaryModelId(
  modelId: string | null | undefined,
  verifiedModels: readonly AssistantLocalModelSpec[]
): boolean {
  return (
    typeof modelId === 'string' &&
    isKnownLocalSummaryModel(modelId) &&
    verifiedModels.some((model) => model.id === modelId)
  );
}

export function interpretSummaryAppendResult(result: NoteSummaryAppendResult): {
  readonly accepted: boolean;
  readonly confirmedNothingSaved: boolean;
} {
  if (result === false) {
    return { accepted: false, confirmedNothingSaved: false };
  }
  if (typeof result === 'object' && result !== null && 'ok' in result) {
    return result.ok === true
      ? { accepted: true, confirmedNothingSaved: false }
      : {
          accepted: false,
          confirmedNothingSaved: result.nothingSaved === true,
        };
  }
  return { accepted: true, confirmedNothingSaved: false };
}

export function canAppendSummary(params: {
  locked: boolean;
  archived: boolean;
  isNoPermission: boolean;
  canEditNote: boolean;
  noteId: string | null;
  phase: NoteSummaryRunPhase;
  failure: NoteSummaryFailure | null;
  summaryText: string;
  appending: boolean;
  appendAttempted: boolean;
}): boolean {
  if (
    params.locked ||
    params.archived ||
    params.isNoPermission ||
    !params.canEditNote ||
    !params.noteId ||
    params.appending ||
    params.appendAttempted
  ) {
    return false;
  }
  if (params.phase !== 'ready' || params.failure !== null) {
    return false;
  }
  const trimmed = params.summaryText.trim();
  return trimmed.length > 0 && trimmed.length <= NOTES_SUMMARY_MAX_OUTPUT_CHARS;
}
