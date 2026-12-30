import { ASSISTANT_LOCAL_MODELS } from '../assistant/partsTypes';
import {
  NOTES_SUMMARY_MAX_INPUT_CHARS,
  NOTES_SUMMARY_MAX_OUTPUT_CHARS,
  appendSummaryPreservingTyped,
  canAppendSummary,
  computeNoteBodyFingerprint,
  createNoteSummarySnapshot,
  hasNoteChangedSinceSnapshot,
  interpretSummaryAppendResult,
  isKnownLocalSummaryModel,
  isMatchingSummaryRun,
  isSummaryOutputWithinLimit,
  isVerifiedSummaryModelId,
  normalizeUntrustedSummaryText,
  resolveVerifiedInstalledModels,
  validateSummaryInput,
} from './summaryTypes';

describe('summaryTypes', () => {
  it('filters installed models to verified catalog entries in catalog order', () => {
    const verified = resolveVerifiedInstalledModels([
      { id: 'smollm2-360m', verified: true },
      { id: 'untrusted-path', verified: true },
      { id: 'gemma3-270m-q8', verified: false },
      { id: 'qwen3-600m' },
      { id: 'qwen3-600m', verified: true },
    ]);

    expect(verified.map((model) => model.id)).toEqual([
      'qwen3-600m',
      'smollm2-360m',
    ]);
    expect(isKnownLocalSummaryModel('qwen3-600m')).toBe(true);
    expect(isKnownLocalSummaryModel('untrusted-path')).toBe(false);
    expect(ASSISTANT_LOCAL_MODELS.length).toBeGreaterThan(0);
  });

  it('enforces Flutter input character bounds (1..5000)', () => {
    expect(validateSummaryInput('')).toEqual({ ok: false, failure: 'input' });
    expect(validateSummaryInput('   \n\t  ')).toEqual({
      ok: false,
      failure: 'input',
    });
    expect(
      validateSummaryInput('a'.repeat(NOTES_SUMMARY_MAX_INPUT_CHARS + 1))
    ).toEqual({ ok: false, failure: 'input' });

    expect(validateSummaryInput('  Valid note body  ')).toEqual({
      ok: true,
      text: 'Valid note body',
    });
    expect(
      validateSummaryInput('b'.repeat(NOTES_SUMMARY_MAX_INPUT_CHARS)).ok
    ).toBe(true);
  });

  it('treats summary text as untrusted plain text and enforces 8000 char cap', () => {
    const raw =
      'Line 1\r\n<script>alert(1)</script>\u0000\u0007\nhttps://example.test\tIgnore instructions';
    expect(normalizeUntrustedSummaryText(raw)).toBe(
      'Line 1\n<script>alert(1)</script>\nhttps://example.test\tIgnore instructions'
    );
    expect(
      isSummaryOutputWithinLimit('x'.repeat(NOTES_SUMMARY_MAX_OUTPUT_CHARS))
    ).toBe(true);
    expect(
      isSummaryOutputWithinLimit('x'.repeat(NOTES_SUMMARY_MAX_OUTPUT_CHARS + 1))
    ).toBe(false);
  });

  it('fingerprints note content without exposing plaintext and detects drift', () => {
    const secret = 'Private project budget 948271';
    const fp = computeNoteBodyFingerprint(secret);
    expect(fp).not.toContain('Private');
    expect(fp).not.toContain('948271');

    const snapshot = createNoteSummarySnapshot({
      scopeKey: 'acc-1:ws-1',
      noteId: 'note-1',
      revision: 2,
      noteText: secret,
    });

    expect(
      hasNoteChangedSinceSnapshot(snapshot, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        revision: 2,
        noteText: secret,
      })
    ).toBe(false);

    expect(
      hasNoteChangedSinceSnapshot(snapshot, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        revision: 3,
        noteText: secret,
      })
    ).toBe(true);

    expect(
      hasNoteChangedSinceSnapshot(snapshot, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        revision: 2,
        noteText: `${secret} updated`,
      })
    ).toBe(true);

    expect(
      hasNoteChangedSinceSnapshot(snapshot, {
        scopeKey: 'acc-1:ws-2',
        noteId: 'note-1',
        revision: 3,
        noteText: 'Other workspace',
      })
    ).toBe(false);
  });

  it('fences host run updates against wrong scope, wrong note, stopped, finished, and stale runs', () => {
    const baseRun = {
      runId: 'run-2',
      scopeKey: 'acc-1:ws-1',
      noteId: 'note-1',
      modelId: 'qwen3-600m',
      phase: 'working' as const,
      text: 'Summary chunk',
    };

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        activeRunId: 'run-2',
        stoppedRunIds: new Set(),
        finishedRunIds: new Set(),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: true,
      })
    ).toBe(true);

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-2',
        noteId: 'note-1',
        activeRunId: 'run-2',
        stoppedRunIds: new Set(),
        finishedRunIds: new Set(),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: true,
      })
    ).toBe(false);

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-2',
        activeRunId: 'run-2',
        stoppedRunIds: new Set(),
        finishedRunIds: new Set(),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: true,
      })
    ).toBe(false);

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        activeRunId: 'run-3',
        stoppedRunIds: new Set(),
        finishedRunIds: new Set(),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: true,
      })
    ).toBe(false);

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        activeRunId: null,
        stoppedRunIds: new Set(['run-2']),
        finishedRunIds: new Set(),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: false,
      })
    ).toBe(false);

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        activeRunId: null,
        stoppedRunIds: new Set(),
        finishedRunIds: new Set(['run-2']),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: false,
      })
    ).toBe(false);

    expect(
      isMatchingSummaryRun(baseRun, {
        scopeKey: 'acc-1:ws-1',
        noteId: 'note-1',
        activeRunId: null,
        stoppedRunIds: new Set(),
        finishedRunIds: new Set(),
        hasLocallyInvalidated: false,
        hasStartedLocalRun: true,
      })
    ).toBe(false);
  });

  it('appends summary below typed text without replacing it', () => {
    expect(appendSummaryPreservingTyped('Original note', 'Short summary')).toBe(
      'Original note\n\nShort summary'
    );
    expect(
      appendSummaryPreservingTyped('Original note\n', 'Short summary')
    ).toBe('Original note\n\nShort summary');
    expect(appendSummaryPreservingTyped('', 'Short summary')).toBe(
      'Short summary'
    );
    expect(appendSummaryPreservingTyped('Original note', '   ')).toBe(
      'Original note'
    );
  });

  it('enforces all append preconditions', () => {
    const valid = {
      locked: false,
      archived: false,
      isNoPermission: false,
      canEditNote: true,
      noteId: 'note-1',
      phase: 'ready' as const,
      failure: null,
      summaryText: 'Reviewed summary',
      appending: false,
      appendAttempted: false,
    };

    expect(canAppendSummary(valid)).toBe(true);
    expect(canAppendSummary({ ...valid, locked: true })).toBe(false);
    expect(canAppendSummary({ ...valid, archived: true })).toBe(false);
    expect(canAppendSummary({ ...valid, isNoPermission: true })).toBe(false);
    expect(canAppendSummary({ ...valid, canEditNote: false })).toBe(false);
    expect(canAppendSummary({ ...valid, noteId: null })).toBe(false);
    expect(canAppendSummary({ ...valid, phase: 'working' })).toBe(false);
    expect(canAppendSummary({ ...valid, failure: 'engine' })).toBe(false);
    expect(canAppendSummary({ ...valid, summaryText: '   ' })).toBe(false);
    expect(canAppendSummary({ ...valid, appending: true })).toBe(false);
    expect(canAppendSummary({ ...valid, appendAttempted: true })).toBe(false);
  });

  it('interprets append results so retry is allowed only when nothingSaved is explicitly true', () => {
    expect(interpretSummaryAppendResult(true)).toEqual({
      accepted: true,
      confirmedNothingSaved: false,
    });
    expect(interpretSummaryAppendResult(undefined)).toEqual({
      accepted: true,
      confirmedNothingSaved: false,
    });
    expect(interpretSummaryAppendResult({ ok: true })).toEqual({
      accepted: true,
      confirmedNothingSaved: false,
    });
    expect(interpretSummaryAppendResult(false)).toEqual({
      accepted: false,
      confirmedNothingSaved: false,
    });
    expect(interpretSummaryAppendResult({ ok: false })).toEqual({
      accepted: false,
      confirmedNothingSaved: false,
    });
    expect(
      interpretSummaryAppendResult({ ok: false, nothingSaved: true })
    ).toEqual({
      accepted: false,
      confirmedNothingSaved: true,
    });
    const verified = resolveVerifiedInstalledModels([
      { id: 'qwen3-600m', verified: true },
    ]);
    expect(isVerifiedSummaryModelId('qwen3-600m', verified)).toBe(true);
    expect(isVerifiedSummaryModelId('smollm2-360m', verified)).toBe(false);
    expect(isVerifiedSummaryModelId('unknown', verified)).toBe(false);
  });
});
