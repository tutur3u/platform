import { useEffect, useMemo, useRef, useState } from 'react';
import { useSubmitLock } from '../../ui';
import type { AssistantLocalModelSpec } from '../assistant/partsTypes';
import {
  NOTES_SUMMARY_MAX_OUTPUT_CHARS,
  appendSummaryPreservingTyped,
  buildNoteSummaryScopeId,
  canAppendSummary,
  createNoteSummarySnapshot,
  createSummaryRunId,
  hasNoteChangedSinceSnapshot,
  interpretSummaryAppendResult,
  isMatchingSummaryRun,
  isSummaryOutputWithinLimit,
  isVerifiedSummaryModelId,
  normalizeUntrustedSummaryText,
  resolveVerifiedInstalledModels,
  validateSummaryInput,
  type NoteSummaryAppendRequest,
  type NoteSummaryAppendResult,
  type NoteSummaryFailure,
  type NoteSummaryGenerateRequest,
  type NoteSummaryInstalledModel,
  type NoteSummaryRunPhase,
  type NoteSummaryRunState,
  type NoteSummarySnapshot,
  type NoteSummaryStopRequest,
  type NoteSummaryStreamSink,
} from './summaryTypes';

export interface UseNoteSummaryControllerOptions {
  visible: boolean;
  scopeKey: string;
  noteId: string | null;
  locked: boolean;
  noteText: string;
  noteRevision: number | string | null;
  archived: boolean;
  isNoPermission: boolean;
  canEditNote: boolean;
  deviceSupported: boolean;
  discoveringModels: boolean;
  installedModels?: readonly NoteSummaryInstalledModel[];
  run?: NoteSummaryRunState | null;
  saving: boolean;
  onGenerate: (
    request: NoteSummaryGenerateRequest,
    sink: NoteSummaryStreamSink
  ) => void | string | Promise<string | void>;
  onStop?: (request: NoteSummaryStopRequest) => void | Promise<void>;
  onAppend: (
    request: NoteSummaryAppendRequest
  ) => NoteSummaryAppendResult | Promise<NoteSummaryAppendResult>;
  onClose: () => void;
}

export interface NoteSummaryControllerResult {
  verifiedModels: readonly AssistantLocalModelSpec[];
  selectedModelId: string | null;
  phase: NoteSummaryRunPhase;
  failure: NoteSummaryFailure | null;
  streamingText: string;
  draftSummary: string;
  saveFailed: boolean;
  appendAttempted: boolean;
  appendCompleted: boolean;
  confirmDiscardOpen: boolean;
  confirmNoteChangedOpen: boolean;
  isBusy: boolean;
  isAppending: boolean;
  noteChangedSinceRun: boolean;
  canAppend: boolean;
  setConfirmDiscardOpen: (open: boolean) => void;
  setConfirmNoteChangedOpen: (open: boolean) => void;
  handleSelectModel: (modelId: string) => void;
  handleChangeDraftSummary: (next: string) => void;
  handleGenerate: () => void;
  handleStop: () => void;
  handleAppendPress: () => void;
  executeAppend: () => void;
  handleDiscardImmediate: () => void;
  handleRequestClose: () => void;
}

export function useNoteSummaryController({
  visible,
  scopeKey,
  noteId,
  locked,
  noteText,
  noteRevision,
  archived,
  isNoPermission,
  canEditNote,
  deviceSupported,
  discoveringModels,
  installedModels,
  run = null,
  saving,
  onGenerate,
  onStop,
  onAppend,
  onClose,
}: UseNoteSummaryControllerOptions): NoteSummaryControllerResult {
  const verifiedModels = useMemo(
    () => resolveVerifiedInstalledModels(installedModels),
    [installedModels]
  );

  const [selectedModelId, setSelectedModelId] = useState<string | null>(
    () => verifiedModels[0]?.id ?? null
  );
  const [phase, setPhase] = useState<NoteSummaryRunPhase>('idle');
  const [failure, setFailure] = useState<NoteSummaryFailure | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [draftSummary, setDraftSummary] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const [appendAttempted, setAppendAttempted] = useState(false);
  const [appendCompleted, setAppendCompleted] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [confirmNoteChangedOpen, setConfirmNoteChangedOpen] = useState(false);

  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  const lockedRef = useRef(locked);
  const noteTextRef = useRef(noteText);
  const noteRevisionRef = useRef(noteRevision);
  const onStopRef = useRef(onStop);
  const activeIdentityRef = useRef(buildNoteSummaryScopeId(scopeKey, noteId));
  const runSequenceRef = useRef(0);
  const activeRunIdRef = useRef<string | null>(null);
  const completedRunIdRef = useRef<string | null>(null);
  const stoppedRunIdsRef = useRef<Set<string>>(new Set());
  const finishedRunIdsRef = useRef<Set<string>>(new Set());
  const locallyInvalidatedRef = useRef(false);
  const streamBufferRef = useRef('');
  const startedSnapshotRef = useRef<NoteSummarySnapshot | null>(null);
  const userEditedSummaryRef = useRef(false);
  const appendAttemptedRef = useRef(false);

  visibleRef.current = visible;
  lockedRef.current = locked;
  noteTextRef.current = noteText;
  noteRevisionRef.current = noteRevision;
  onStopRef.current = onStop;
  activeIdentityRef.current = buildNoteSummaryScopeId(scopeKey, noteId);

  const notifyStopSafe = (runId: string) => {
    if (!noteId || !onStopRef.current) return;
    try {
      const result = onStopRef.current({ runId, scopeKey, noteId });
      if (result && typeof (result as PromiseLike<void>).then === 'function') {
        Promise.resolve(result).catch(() => undefined);
      }
    } catch {
      // Stop errors must never crash or expose note/summary content.
    }
  };

  const cancelInFlightRun = () => {
    const runningId = activeRunIdRef.current;
    if (!runningId) return false;
    stoppedRunIdsRef.current.add(runningId);
    activeRunIdRef.current = null;
    streamBufferRef.current = '';
    notifyStopSafe(runningId);
    return true;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelInFlightRun();
    };
    // Unmount cleanup runs once per scope/note instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (verifiedModels.length === 0) {
      setSelectedModelId(null);
      return;
    }
    if (!verifiedModels.some((model) => model.id === selectedModelId)) {
      setSelectedModelId(verifiedModels[0]?.id ?? null);
    }
  }, [selectedModelId, verifiedModels]);

  useEffect(() => {
    if (!visible || isNoPermission) {
      cancelInFlightRun();
      if (completedRunIdRef.current) {
        finishedRunIdsRef.current.add(completedRunIdRef.current);
      }
      locallyInvalidatedRef.current = true;
      completedRunIdRef.current = null;
      startedSnapshotRef.current = null;
      userEditedSummaryRef.current = false;
      appendAttemptedRef.current = false;
      setPhase('idle');
      setFailure(null);
      setStreamingText('');
      setDraftSummary('');
      setSaveFailed(false);
      setAppendAttempted(false);
      setAppendCompleted(false);
      setConfirmDiscardOpen(false);
      setConfirmNoteChangedOpen(false);
      return;
    }
    locallyInvalidatedRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNoPermission, visible]);

  useEffect(() => {
    if (!archived) return;
    if (cancelInFlightRun()) {
      setStreamingText('');
      setPhase('stopped');
    }
    setConfirmNoteChangedOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archived]);

  useEffect(() => {
    if (!visible || isNoPermission || locked) return;
    if (archived || !deviceSupported) {
      if (cancelInFlightRun()) {
        setStreamingText('');
        setPhase(archived ? 'stopped' : 'error');
        if (!archived) setFailure('unsupported');
      }
      return;
    }
    if (
      !isMatchingSummaryRun(run, {
        scopeKey,
        noteId,
        activeRunId: activeRunIdRef.current,
        stoppedRunIds: stoppedRunIdsRef.current,
        finishedRunIds: finishedRunIdsRef.current,
        hasLocallyInvalidated: locallyInvalidatedRef.current,
        hasStartedLocalRun: runSequenceRef.current > 0,
      })
    ) {
      return;
    }

    if (!isVerifiedSummaryModelId(run.modelId, verifiedModels)) {
      stoppedRunIdsRef.current.add(run.runId);
      activeRunIdRef.current = null;
      streamBufferRef.current = '';
      notifyStopSafe(run.runId);
      setStreamingText('');
      if (!userEditedSummaryRef.current) setDraftSummary('');
      setFailure('missingModel');
      setPhase('error');
      return;
    }

    if (!startedSnapshotRef.current && noteId) {
      startedSnapshotRef.current = createNoteSummarySnapshot({
        scopeKey,
        noteId,
        revision:
          run.noteRevision !== undefined
            ? run.noteRevision
            : (noteRevisionRef.current ?? null),
        noteText: noteTextRef.current,
      });
    }

    const normalized = normalizeUntrustedSummaryText(run.text);
    if (!isSummaryOutputWithinLimit(normalized)) {
      stoppedRunIdsRef.current.add(run.runId);
      activeRunIdRef.current = null;
      streamBufferRef.current = '';
      notifyStopSafe(run.runId);
      setStreamingText('');
      setDraftSummary('');
      setFailure('engine');
      setPhase('error');
      return;
    }

    if (run.phase === 'preparing') {
      activeRunIdRef.current = run.runId;
      setFailure(null);
      setPhase('preparing');
      return;
    }

    if (run.phase === 'working') {
      activeRunIdRef.current = run.runId;
      streamBufferRef.current = normalized;
      setFailure(null);
      setStreamingText(normalized);
      setPhase('working');
      return;
    }

    if (run.phase === 'stopped') {
      stoppedRunIdsRef.current.add(run.runId);
      activeRunIdRef.current = null;
      streamBufferRef.current = '';
      setStreamingText('');
      setDraftSummary('');
      setFailure(null);
      setPhase('stopped');
      return;
    }

    if (run.phase === 'error') {
      finishedRunIdsRef.current.add(run.runId);
      activeRunIdRef.current = null;
      streamBufferRef.current = '';
      setStreamingText('');
      if (!userEditedSummaryRef.current) {
        setDraftSummary('');
      }
      setFailure(run.failure ?? 'engine');
      setPhase('error');
      return;
    }

    const trimmed = normalized.trim();
    finishedRunIdsRef.current.add(run.runId);
    activeRunIdRef.current = null;
    streamBufferRef.current = '';
    if (!trimmed) {
      setStreamingText('');
      if (!userEditedSummaryRef.current) {
        setDraftSummary('');
      }
      setFailure('engine');
      setPhase('error');
      return;
    }
    completedRunIdRef.current = run.runId;
    setFailure(null);
    setStreamingText('');
    if (!userEditedSummaryRef.current) {
      setDraftSummary(trimmed);
    }
    setPhase('ready');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    archived,
    deviceSupported,
    isNoPermission,
    locked,
    noteId,
    run,
    scopeKey,
    verifiedModels,
    visible,
  ]);

  const appendLock = useSubmitLock({ locked: saving });
  const isBusy = phase === 'preparing' || phase === 'working';
  const isAppending = appendLock.isLocked;

  const noteChangedSinceRun = hasNoteChangedSinceSnapshot(
    startedSnapshotRef.current,
    { scopeKey, noteId, revision: noteRevision, noteText }
  );

  const canAppend = canAppendSummary({
    locked,
    archived,
    isNoPermission,
    canEditNote,
    noteId,
    phase,
    failure,
    summaryText: draftSummary,
    appending: isAppending,
    appendAttempted,
  });

  const stopActiveRun = (nextPhase: 'idle' | 'stopped') => {
    cancelInFlightRun();
    locallyInvalidatedRef.current = true;
    completedRunIdRef.current = null;
    userEditedSummaryRef.current = false;
    setStreamingText('');
    setDraftSummary('');
    setFailure(null);
    setSaveFailed(false);
    setConfirmNoteChangedOpen(false);
    setPhase(nextPhase);
  };

  const handleSelectModel = (nextModelId: string) => {
    if (isBusy || isAppending || appendAttempted) return;
    if (nextModelId === selectedModelId) return;
    setSelectedModelId(nextModelId);
    startedSnapshotRef.current = null;
    stopActiveRun('idle');
  };

  const handleGenerate = () => {
    if (
      locked ||
      archived ||
      isNoPermission ||
      !noteId ||
      isBusy ||
      isAppending ||
      appendAttempted ||
      discoveringModels
    ) {
      return;
    }
    if (!deviceSupported) {
      setFailure('unsupported');
      setPhase('error');
      return;
    }
    if (
      selectedModelId === null ||
      !isVerifiedSummaryModelId(selectedModelId, verifiedModels)
    ) {
      setFailure('missingModel');
      setPhase('error');
      return;
    }
    const inputCheck = validateSummaryInput(noteText);
    if (!inputCheck.ok) {
      setFailure('input');
      setPhase('error');
      return;
    }

    const runId = createSummaryRunId(
      scopeKey,
      noteId,
      (runSequenceRef.current += 1)
    );
    const identity = activeIdentityRef.current;
    locallyInvalidatedRef.current = false;
    activeRunIdRef.current = runId;
    completedRunIdRef.current = null;
    streamBufferRef.current = '';
    userEditedSummaryRef.current = false;
    startedSnapshotRef.current = createNoteSummarySnapshot({
      scopeKey,
      noteId,
      revision: noteRevision,
      noteText,
    });

    setFailure(null);
    setSaveFailed(false);
    setStreamingText('');
    setDraftSummary('');
    setConfirmNoteChangedOpen(false);
    setPhase('preparing');

    const isCurrentRun = () =>
      mountedRef.current &&
      visibleRef.current &&
      !lockedRef.current &&
      activeIdentityRef.current === identity &&
      activeRunIdRef.current === runId &&
      !stoppedRunIdsRef.current.has(runId);

    const failCurrentRun = (nextFailure: NoteSummaryFailure) => {
      if (!isCurrentRun()) return;
      finishedRunIdsRef.current.add(runId);
      activeRunIdRef.current = null;
      streamBufferRef.current = '';
      setStreamingText('');
      setDraftSummary('');
      setFailure(nextFailure);
      setPhase('error');
    };

    const abortOversized = () => {
      stoppedRunIdsRef.current.add(runId);
      activeRunIdRef.current = null;
      streamBufferRef.current = '';
      notifyStopSafe(runId);
      setStreamingText('');
      setDraftSummary('');
      setFailure('engine');
      setPhase('error');
    };

    const sink: NoteSummaryStreamSink = {
      setPhase: (nextPhase) => {
        if (isCurrentRun()) setPhase(nextPhase);
      },
      pushChunk: (chunk) => {
        if (!isCurrentRun()) return;
        const nextText =
          streamBufferRef.current + normalizeUntrustedSummaryText(chunk);
        if (!isSummaryOutputWithinLimit(nextText)) {
          abortOversized();
          return;
        }
        streamBufferRef.current = nextText;
        setStreamingText(nextText);
        setPhase('working');
      },
      complete: (finalText) => {
        if (!isCurrentRun()) return;
        const raw =
          finalText !== undefined
            ? normalizeUntrustedSummaryText(finalText)
            : streamBufferRef.current;
        if (!isSummaryOutputWithinLimit(raw)) {
          abortOversized();
          return;
        }
        const trimmed = raw.trim();
        if (!trimmed) {
          failCurrentRun('engine');
          return;
        }
        finishedRunIdsRef.current.add(runId);
        activeRunIdRef.current = null;
        completedRunIdRef.current = runId;
        streamBufferRef.current = '';
        setStreamingText('');
        setDraftSummary(trimmed);
        setFailure(null);
        setPhase('ready');
      },
      fail: failCurrentRun,
    };

    try {
      const result = onGenerate(
        {
          runId,
          scopeKey,
          noteId,
          modelId: selectedModelId,
          input: inputCheck.text,
          noteRevision,
        },
        sink
      );
      if (typeof result === 'string') {
        sink.complete(result);
      } else if (
        result &&
        typeof (result as PromiseLike<string | void>).then === 'function'
      ) {
        Promise.resolve(result).then(
          (resolved) => {
            if (typeof resolved === 'string') sink.complete(resolved);
          },
          () => failCurrentRun('engine')
        );
      }
    } catch {
      failCurrentRun('engine');
    }
  };

  const executeAppend = () => {
    if (
      appendAttemptedRef.current ||
      lockedRef.current ||
      archived ||
      isNoPermission ||
      !canEditNote ||
      !noteId
    ) {
      return;
    }
    const trimmed = normalizeUntrustedSummaryText(draftSummary).trim();
    if (!trimmed || trimmed.length > NOTES_SUMMARY_MAX_OUTPUT_CHARS) return;

    const identity = activeIdentityRef.current;
    const currentNoteChanged = hasNoteChangedSinceSnapshot(
      startedSnapshotRef.current,
      {
        scopeKey,
        noteId,
        revision: noteRevisionRef.current ?? null,
        noteText: noteTextRef.current,
      }
    );

    const request: NoteSummaryAppendRequest = {
      runId: completedRunIdRef.current ?? activeRunIdRef.current ?? 'summary',
      scopeKey,
      noteId,
      summaryText: trimmed,
      combinedBody: appendSummaryPreservingTyped(noteTextRef.current, trimmed),
      startedRevision: startedSnapshotRef.current?.revision ?? null,
      currentRevision: noteRevisionRef.current ?? null,
      noteChanged: currentNoteChanged,
    };

    appendAttemptedRef.current = true;
    setAppendAttempted(true);
    setSaveFailed(false);
    setConfirmNoteChangedOpen(false);

    appendLock.run(async () => {
      let outcome: { accepted: boolean; confirmedNothingSaved: boolean } = {
        accepted: false,
        confirmedNothingSaved: false,
      };
      try {
        outcome = interpretSummaryAppendResult(await onAppend(request));
      } catch {
        outcome = { accepted: false, confirmedNothingSaved: false };
      }
      if (
        !mountedRef.current ||
        activeIdentityRef.current !== identity ||
        lockedRef.current
      ) {
        return;
      }
      if (outcome.accepted) {
        setAppendCompleted(true);
        onClose();
      } else {
        setSaveFailed(true);
        if (outcome.confirmedNothingSaved) {
          appendAttemptedRef.current = false;
          setAppendAttempted(false);
        }
      }
    });
  };

  const handleAppendPress = () => {
    if (!canAppend) return;
    if (noteChangedSinceRun) {
      setConfirmNoteChangedOpen(true);
      return;
    }
    executeAppend();
  };

  const hasUnsavedWork =
    !appendCompleted && (isBusy || draftSummary.trim().length > 0);

  const handleDiscardImmediate = () => {
    if (isAppending) return;
    stopActiveRun('idle');
    onClose();
  };

  const handleRequestClose = () => {
    if (isAppending) return;
    if (!isNoPermission && hasUnsavedWork) {
      setConfirmDiscardOpen(true);
      return;
    }
    handleDiscardImmediate();
  };

  return {
    verifiedModels,
    selectedModelId,
    phase,
    failure,
    streamingText,
    draftSummary,
    saveFailed,
    appendAttempted,
    appendCompleted,
    confirmDiscardOpen,
    confirmNoteChangedOpen,
    isBusy,
    isAppending,
    noteChangedSinceRun,
    canAppend,
    setConfirmDiscardOpen,
    setConfirmNoteChangedOpen,
    handleSelectModel,
    handleChangeDraftSummary: (next: string) => {
      userEditedSummaryRef.current = true;
      setDraftSummary(normalizeUntrustedSummaryText(next));
    },
    handleGenerate,
    handleStop: () => stopActiveRun('stopped'),
    handleAppendPress,
    executeAppend,
    handleDiscardImmediate,
    handleRequestClose,
  };
}
