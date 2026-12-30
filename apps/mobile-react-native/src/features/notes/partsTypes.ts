import { matchesSearchQuery, normalizeSearchText } from '../../ui';
import { parseHttpUrl } from '../../logic/shared/url';

export type NoteLinkKind = 'task' | 'event' | 'finance' | 'note' | 'meeting';

export const NOTE_LINK_KINDS: readonly NoteLinkKind[] = [
  'task',
  'event',
  'finance',
  'note',
  'meeting',
];

export const NOTE_LINK_PICKER_LIMIT = 30;
export const NOTE_VOICE_MAX_SECONDS = 120;

export type NoteLinkKindPermissions = Partial<Record<NoteLinkKind, boolean>>;

export interface NoteLinkOption {
  readonly id: string;
  readonly kind: NoteLinkKind;
  readonly title: string;
  readonly url: string;
  /** Optional workspace id used for defense-in-depth workspace isolation. */
  readonly workspaceId?: string;
  /** Explicit visibility flag; items with `canView === false` are never shown. */
  readonly canView?: boolean;
  /** Mirrors Flutter PendingSyncFrame for locally queued records. */
  readonly pendingSync?: boolean;
}

export interface NoteLinkSearchRequest {
  readonly scopeKey: string;
  readonly kind: NoteLinkKind;
  readonly query: string;
  readonly requestId: number;
  readonly refresh: boolean;
}

export interface NoteLinkSearchResponse {
  readonly scopeKey: string;
  readonly kind: NoteLinkKind;
  readonly query: string;
  readonly requestId?: number;
  readonly items: readonly NoteLinkOption[];
}

export interface NoteChecklistLine {
  readonly key: string;
  readonly lineIndex: number;
  readonly start?: number;
  readonly length?: number;
  readonly text: string;
  readonly checked: boolean;
  readonly rawLine: string;
}

export interface NoteTaskBoardOption {
  readonly id: string;
  readonly name: string;
}

export interface NoteTaskListOption {
  readonly id: string;
  readonly boardId?: string;
  readonly name: string;
}

/** Exact server payload for POST /api/v1/workspaces/:wsId/tasks. */
export interface NoteTaskCreatePayload {
  readonly name: string;
  readonly listId: string;
}

export type NoteTaskLineOutcomeStatus = 'created' | 'failed';

export interface NoteTaskLineOutcome {
  readonly lineKey: string;
  readonly lineIndex: number;
  readonly start?: number;
  readonly length?: number;
  readonly rawLine: string;
  readonly text: string;
  readonly status: NoteTaskLineOutcomeStatus;
  readonly taskId?: string;
  readonly errorMessage?: string;
}

export interface NoteTaskConversionSummary {
  readonly boardId: string;
  readonly boardName: string;
  readonly listId: string;
  readonly listName: string;
  readonly results: readonly NoteTaskLineOutcome[];
  /** Preserved verbatim note body; converting lines never removes note text. */
  readonly noteBody: string;
}

export type NoteVoiceJobStatus =
  | 'pending'
  | 'transcribing'
  | 'summarizing'
  | 'completed'
  | 'failed'
  | 'review_required';

export type NoteVoiceCaptureStatus =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'paused'
  | 'finishing';

export type NoteVoiceCaptureError = 'permission' | 'recording';

export interface NoteVoiceCaptureState {
  readonly status: NoteVoiceCaptureStatus;
  readonly seconds: number;
  readonly levels?: readonly number[];
  readonly error?: NoteVoiceCaptureError | null;
  readonly hasRecording?: boolean;
  readonly isPlaying?: boolean;
}

export interface NoteVoiceActionItem {
  readonly task: string;
  readonly owner: string | null;
  readonly dueDate: string | null;
  readonly evidence: string;
}

export interface NoteVoiceRecommendation {
  readonly suggestion: string;
  readonly evidence: string;
}

export interface NoteVoiceArtifact {
  readonly title?: string;
  readonly summary?: string;
  readonly decisions?: readonly string[];
  readonly actionItems?: readonly NoteVoiceActionItem[];
  readonly recommendations?: readonly NoteVoiceRecommendation[];
  readonly openQuestions?: readonly string[];
}

export interface NoteVoiceJob {
  readonly id: string;
  readonly workspaceId: string;
  readonly status: NoteVoiceJobStatus;
  readonly revision: number;
  readonly transcript?: string | null;
  readonly artifact?: NoteVoiceArtifact | null;
  readonly errorCode?: string | null;
}

export interface NoteTipTapTextNode {
  readonly type: 'text';
  readonly text: string;
}

export interface NoteTipTapParagraphNode {
  readonly type: 'paragraph';
  readonly content?: readonly NoteTipTapTextNode[];
}

export interface NoteTipTapDocument {
  readonly type: 'doc';
  readonly content: readonly NoteTipTapParagraphNode[];
}

/** Exact server payload for POST /api/v1/workspaces/:wsId/notes. */
export interface NoteVoiceServerNotePayload {
  readonly id?: string;
  readonly title: string;
  readonly content: NoteTipTapDocument;
}

export interface NoteVoiceSaveRequest {
  readonly jobId?: string;
  readonly title: string;
  readonly reviewedText: string;
  /** Existing typed note body plus reviewed voice text; never replaces typed text. */
  readonly combinedBody: string;
  readonly notePayload: NoteVoiceServerNotePayload;
}

const VALID_VOICE_STATUSES: ReadonlySet<string> = new Set<NoteVoiceJobStatus>([
  'pending',
  'transcribing',
  'summarizing',
  'completed',
  'failed',
  'review_required',
]);

const CHECKLIST_LINE_PATTERN = /^\s*(?:[-*+]\s+)?\[([ xX])\]\s+(.*)$/;

export function buildNotePartScopeId(
  scopeKey: string,
  noteId?: string | null
): string {
  return `${scopeKey}::${noteId ?? 'none'}`;
}

export function resolveSafeHttpsUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.scheme !== 'https') return null;
  return parsed.href;
}

export function getAllowedLinkKinds(
  permissions?: NoteLinkKindPermissions
): readonly NoteLinkKind[] {
  if (!permissions) return [];
  return NOTE_LINK_KINDS.filter((kind) => permissions[kind] === true);
}

export function filterVisibleWorkspaceLinks(
  options: readonly NoteLinkOption[],
  params: {
    kind: NoteLinkKind;
    query: string;
    workspaceId?: string | null;
    permissions?: NoteLinkKindPermissions;
  }
): readonly NoteLinkOption[] {
  const { kind, query, workspaceId, permissions } = params;
  if (permissions?.[kind] !== true) return [];
  const trimmedWorkspace = workspaceId?.trim() ?? '';
  if (trimmedWorkspace.length === 0) return [];

  const seen = new Set<string>();
  const result: NoteLinkOption[] = [];

  for (const option of options) {
    if (option.kind !== kind) continue;
    if (option.canView === false) continue;
    if (
      typeof option.workspaceId !== 'string' ||
      option.workspaceId.trim() !== trimmedWorkspace
    ) {
      continue;
    }
    const safeUrl = resolveSafeHttpsUrl(option.url);
    if (!safeUrl) continue;
    if (!matchesSearchQuery([option.title], query)) continue;
    if (!option.id || seen.has(option.id)) continue;

    seen.add(option.id);
    result.push({
      ...option,
      url: safeUrl,
    });
    if (result.length >= NOTE_LINK_PICKER_LIMIT) break;
  }

  return result;
}

export function isMatchingLinkSearchResponse(
  response: NoteLinkSearchResponse | null | undefined,
  params: {
    scopeKey: string;
    kind: NoteLinkKind;
    query: string;
    latestRequestId: number;
  }
): response is NoteLinkSearchResponse {
  if (!response) return false;
  if (response.scopeKey !== params.scopeKey) return false;
  if (response.kind !== params.kind) return false;
  if (
    normalizeSearchText(response.query) !== normalizeSearchText(params.query)
  ) {
    return false;
  }
  if (
    response.requestId !== undefined &&
    response.requestId < params.latestRequestId
  ) {
    return false;
  }
  return true;
}

export function extractNoteChecklistLines(
  body: string
): readonly NoteChecklistLine[] {
  if (!body) return [];
  const result: NoteChecklistLine[] = [];
  let lineIndex = 0;
  let offset = 0;

  while (offset <= body.length) {
    const nextLf = body.indexOf('\n', offset);
    const lineEnd = nextLf === -1 ? body.length : nextLf;
    const rawLineWithCr = body.slice(offset, lineEnd);
    const rawLine = rawLineWithCr.endsWith('\r')
      ? rawLineWithCr.slice(0, -1)
      : rawLineWithCr;
    const match = CHECKLIST_LINE_PATTERN.exec(rawLine);
    if (match) {
      const marker = match[1] ?? ' ';
      const text = (match[2] ?? '').trim();
      if (text) {
        result.push({
          key: `${lineIndex}:${normalizeSearchText(text)}`,
          lineIndex,
          start: offset,
          length: rawLine.length,
          text,
          checked: marker.toLowerCase() === 'x',
          rawLine,
        });
      }
    }
    if (nextLf === -1) break;
    offset = nextLf + 1;
    lineIndex += 1;
  }

  return result;
}

export function preserveNoteLines(body: string | null | undefined): string {
  return body ?? '';
}

export function selectPendingChecklistLines(
  lines: readonly NoteChecklistLine[],
  selectedKeys: ReadonlySet<string>,
  alreadyCreatedKeys: ReadonlySet<string>
): readonly NoteChecklistLine[] {
  return lines.filter(
    (line) => selectedKeys.has(line.key) && !alreadyCreatedKeys.has(line.key)
  );
}

export function isVoiceJobProcessing(
  job: NoteVoiceJob | null | undefined
): boolean {
  if (!job) return false;
  return (
    job.status === 'pending' ||
    job.status === 'transcribing' ||
    job.status === 'summarizing'
  );
}

export function isVoiceJobComplete(
  job: NoteVoiceJob | null | undefined
): boolean {
  return job?.status === 'completed';
}

export function isVoiceJobRetryable(
  job: NoteVoiceJob | null | undefined
): boolean {
  return job?.status === 'failed';
}

export function canSaveVoiceJob(job: NoteVoiceJob | null | undefined): boolean {
  if (!job) return false;
  const hasTranscript = (job.transcript ?? '').trim().length > 0;
  return (isVoiceJobComplete(job) || isVoiceJobRetryable(job)) && hasTranscript;
}

export function canReviewVoiceJob(
  job: NoteVoiceJob | null | undefined
): boolean {
  if (!job) return false;
  return isVoiceJobComplete(job) || canSaveVoiceJob(job);
}

export function isMatchingVoiceJobWorkspace(
  job: NoteVoiceJob | null | undefined,
  workspaceId?: string | null
): boolean {
  if (!job) return false;
  const trimmedWorkspace = workspaceId?.trim() ?? '';
  if (trimmedWorkspace.length === 0 || job.workspaceId.trim().length === 0) {
    return false;
  }
  return job.workspaceId.trim() === trimmedWorkspace;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function readActionItems(value: unknown): readonly NoteVoiceActionItem[] {
  if (!Array.isArray(value)) return [];
  const items: NoteVoiceActionItem[] = [];
  for (const raw of value) {
    if (!isPlainRecord(raw)) continue;
    const task = typeof raw.task === 'string' ? raw.task : '';
    const owner = typeof raw.owner === 'string' ? raw.owner : null;
    const dueDate = typeof raw.dueDate === 'string' ? raw.dueDate : null;
    const evidence = typeof raw.evidence === 'string' ? raw.evidence : '';
    if (!task && !evidence) continue;
    items.push({ task, owner, dueDate, evidence });
  }
  return items;
}

function readRecommendations(
  value: unknown
): readonly NoteVoiceRecommendation[] {
  if (!Array.isArray(value)) return [];
  const items: NoteVoiceRecommendation[] = [];
  for (const raw of value) {
    if (!isPlainRecord(raw)) continue;
    const suggestion = typeof raw.suggestion === 'string' ? raw.suggestion : '';
    const evidence = typeof raw.evidence === 'string' ? raw.evidence : '';
    if (!suggestion && !evidence) continue;
    items.push({ suggestion, evidence });
  }
  return items;
}

/** Matches Flutter NotesVoiceJob.fromJson validation rules. */
export function parseNoteVoiceJob(raw: unknown): NoteVoiceJob | null {
  if (!isPlainRecord(raw)) return null;
  const id = raw.id;
  const workspaceId =
    typeof raw.wsId === 'string'
      ? raw.wsId
      : typeof raw.workspaceId === 'string'
        ? raw.workspaceId
        : null;
  const status = raw.status;
  const revision = raw.revision;

  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    typeof workspaceId !== 'string' ||
    workspaceId.length === 0 ||
    typeof status !== 'string' ||
    !VALID_VOICE_STATUSES.has(status) ||
    typeof revision !== 'number' ||
    !Number.isInteger(revision) ||
    revision < 1
  ) {
    return null;
  }

  if (
    raw.transcript !== undefined &&
    raw.transcript !== null &&
    typeof raw.transcript !== 'string'
  ) {
    return null;
  }
  if (
    raw.errorCode !== undefined &&
    raw.errorCode !== null &&
    typeof raw.errorCode !== 'string'
  ) {
    return null;
  }
  if (
    raw.artifact !== undefined &&
    raw.artifact !== null &&
    !isPlainRecord(raw.artifact)
  ) {
    return null;
  }
  if (
    status === 'completed' &&
    (typeof raw.transcript !== 'string' || !isPlainRecord(raw.artifact))
  ) {
    return null;
  }

  const rawArtifact = isPlainRecord(raw.artifact) ? raw.artifact : null;
  const artifact: NoteVoiceArtifact | null = rawArtifact
    ? {
        title:
          typeof rawArtifact.title === 'string' ? rawArtifact.title : undefined,
        summary:
          typeof rawArtifact.summary === 'string'
            ? rawArtifact.summary
            : undefined,
        decisions: readStringArray(rawArtifact.decisions),
        actionItems: readActionItems(rawArtifact.actionItems),
        recommendations: readRecommendations(rawArtifact.recommendations),
        openQuestions: readStringArray(rawArtifact.openQuestions),
      }
    : null;

  return {
    id,
    workspaceId,
    status: status as NoteVoiceJobStatus,
    revision,
    transcript: typeof raw.transcript === 'string' ? raw.transcript : null,
    artifact,
    errorCode: typeof raw.errorCode === 'string' ? raw.errorCode : null,
  };
}

/** Matches Flutter notes_voice_document.dart paragraph ordering verbatim. */
export function buildVoiceNoteParagraphs(job: NoteVoiceJob): readonly string[] {
  const artifact = job.artifact;
  const paragraphs: string[] = [];

  if (artifact?.summary) {
    paragraphs.push(artifact.summary);
  }
  if (artifact?.decisions) {
    paragraphs.push(...artifact.decisions);
  }
  if (artifact?.actionItems) {
    for (const item of artifact.actionItems) {
      const joined = [item.task, item.owner, item.dueDate, item.evidence]
        .filter(
          (part): part is string => typeof part === 'string' && part.length > 0
        )
        .join(' · ');
      if (joined) paragraphs.push(joined);
    }
  }
  if (artifact?.recommendations) {
    for (const item of artifact.recommendations) {
      const joined = [item.suggestion, item.evidence]
        .filter(
          (part): part is string => typeof part === 'string' && part.length > 0
        )
        .join(' · ');
      if (joined) paragraphs.push(joined);
    }
  }
  if (artifact?.openQuestions) {
    paragraphs.push(...artifact.openQuestions);
  }
  if (job.transcript) {
    paragraphs.push(job.transcript);
  }

  return paragraphs.filter((text) => text.trim().length > 0);
}

export function buildVoiceNotePlainText(job: NoteVoiceJob): string {
  return buildVoiceNoteParagraphs(job).join('\n\n');
}

export function buildVoiceNoteTipTapDocFromText(
  text: string
): NoteTipTapDocument {
  if (text.length === 0) {
    return { type: 'doc', content: [] };
  }
  const lines = text.split(/\r?\n/);
  const content: NoteTipTapParagraphNode[] = lines.map((line) =>
    line.length > 0
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' }
  );
  return { type: 'doc', content };
}

export function buildVoiceNoteTipTapDoc(job: NoteVoiceJob): NoteTipTapDocument {
  return {
    type: 'doc',
    content: buildVoiceNoteParagraphs(job).map((paragraph) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: paragraph }],
    })),
  };
}

/**
 * Appends reviewed voice text below existing typed text without replacing it.
 */
export function appendVoiceTextPreservingTyped(
  existingNoteBody: string | null | undefined,
  reviewedText: string
): string {
  const existing = existingNoteBody ?? '';
  if (reviewedText.trim().length === 0) return existing;
  if (existing.trim().length === 0) return reviewedText;
  const separator = existing.endsWith('\n') ? '\n' : '\n\n';
  return `${existing}${separator}${reviewedText}`;
}

export function formatVoiceDuration(seconds: number): string {
  const clamped = Number.isFinite(seconds)
    ? Math.max(0, Math.floor(seconds))
    : 0;
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
