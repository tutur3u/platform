import {
  type SiteSource,
  siteBodyEditable,
  sitePageBody,
} from '@/lib/site/site-model';

export interface SitePageDraftSnapshot {
  title: string;
  slug: string;
  summary: string;
  markdown: string;
}

export interface PendingTargetReconciliation {
  deliveryEpoch: number;
  targetGeneration: number;
  visitId: number;
  blockId: string | null;
  editsBody: boolean;
  otherBlocks: number;
  markdownBlockCount: number;
  snapshot: SitePageDraftSnapshot;
  updatedAt: string;
}

export interface EntryWriteLedger {
  inFlightCount: number;
  reconciling: boolean;
  uncertain: boolean;
  deliveryEpoch: number;
  targetGeneration: number;
  unresolvedBlockCreate: boolean;
  blockIdConflict: boolean;
  bodyAuthorityLost: boolean;
  bodyAuthorityGained: boolean;
  retainedBlockWriteFailed: boolean;
  hadBodyAuthority: boolean;
  authoritativeEditsBody: boolean;
  observedEditsBody: boolean;
  observedOtherBlocks: number;
  confirmedBlockId: string | null;
  observedBlockId: string | null;
  displacedMarkdownDraft: string | null;
  pendingReconciliation: PendingTargetReconciliation | null;
  lastCommittedSnapshot: SitePageDraftSnapshot | null;
  lastSeenSnapshot: SitePageDraftSnapshot | null;
  lastSeenUpdatedAt: string | null;
}

const DEFINITIVE_PRE_INSERT_STATUSES = new Set([400, 401, 403, 404, 422]);

export function getEntryKey(wsId: string, entryId: string) {
  return `${wsId}:${entryId}`;
}

export function snapshotsEqual(
  a: SitePageDraftSnapshot,
  b: SitePageDraftSnapshot
) {
  return (
    a.title === b.title &&
    a.slug === b.slug &&
    a.summary === b.summary &&
    a.markdown === b.markdown
  );
}

export function createEntryWriteLedger({
  blockId,
  editsBody,
  otherBlocks,
  seenSnapshot,
  seenUpdatedAt,
}: {
  blockId: string | null;
  editsBody: boolean;
  otherBlocks: number;
  seenSnapshot?: SitePageDraftSnapshot;
  seenUpdatedAt?: string;
}): EntryWriteLedger {
  return {
    inFlightCount: 0,
    reconciling: false,
    uncertain: false,
    deliveryEpoch: 0,
    targetGeneration: 0,
    unresolvedBlockCreate: false,
    blockIdConflict: false,
    bodyAuthorityLost: false,
    bodyAuthorityGained: false,
    retainedBlockWriteFailed: false,
    hadBodyAuthority: editsBody || blockId !== null,
    authoritativeEditsBody: editsBody,
    observedEditsBody: editsBody,
    observedOtherBlocks: otherBlocks,
    confirmedBlockId: editsBody ? blockId : null,
    observedBlockId: blockId,
    displacedMarkdownDraft: null,
    pendingReconciliation: null,
    lastCommittedSnapshot: null,
    lastSeenSnapshot: seenSnapshot ?? null,
    lastSeenUpdatedAt: seenUpdatedAt ?? null,
  };
}

export function invalidatePendingTarget(ledger: EntryWriteLedger): boolean {
  const hadPending = ledger.pendingReconciliation !== null;
  ledger.pendingReconciliation = null;
  ledger.targetGeneration += 1;
  return hadPending;
}

export function applyObservedPropSignals(
  ledger: EntryWriteLedger,
  {
    blockId,
    editsBody,
    otherBlocks,
    hasLocalMarkdownDraft,
  }: {
    blockId: string | null;
    editsBody: boolean;
    otherBlocks: number;
    hasLocalMarkdownDraft: boolean;
  }
) {
  const hadPending = invalidatePendingTarget(ledger);
  const blockIdChanged =
    blockId !== null && blockId !== ledger.confirmedBlockId;
  const lostBodyAuthority =
    !editsBody &&
    (ledger.hadBodyAuthority ||
      ledger.authoritativeEditsBody ||
      ledger.confirmedBlockId !== null ||
      ledger.unresolvedBlockCreate ||
      hasLocalMarkdownDraft);
  const gainedBodyAuthority =
    editsBody &&
    !ledger.authoritativeEditsBody &&
    !ledger.bodyAuthorityLost &&
    !ledger.blockIdConflict &&
    !ledger.unresolvedBlockCreate;
  const editsBodyChanged = editsBody !== ledger.authoritativeEditsBody;

  ledger.observedBlockId = blockId;
  ledger.observedEditsBody = editsBody;
  ledger.observedOtherBlocks = otherBlocks;

  if (blockIdChanged) {
    ledger.blockIdConflict = true;
  }
  if (lostBodyAuthority) {
    ledger.bodyAuthorityLost = true;
    ledger.bodyAuthorityGained = false;
    ledger.authoritativeEditsBody = false;
  } else if (gainedBodyAuthority) {
    ledger.bodyAuthorityGained = true;
  } else if (!editsBody && !ledger.hadBodyAuthority) {
    ledger.bodyAuthorityGained = false;
  }

  return {
    blockIdChanged,
    lostBodyAuthority,
    gainedBodyAuthority,
    editsBodyChanged,
    hadPending,
  };
}

export function reconcileEntrySwitch(
  ledger: EntryWriteLedger,
  {
    isExistingLedger,
    incoming,
    blockId,
    editsBody,
    otherBlocks,
    updatedAt,
  }: {
    isExistingLedger: boolean;
    incoming: SitePageDraftSnapshot;
    blockId: string | null;
    editsBody: boolean;
    otherBlocks: number;
    updatedAt: string;
  }
) {
  let nextBaseline = incoming;
  const signals = isExistingLedger
    ? applyObservedPropSignals(ledger, {
        blockId,
        editsBody,
        otherBlocks,
        hasLocalMarkdownDraft: false,
      })
    : {
        blockIdChanged: false,
        lostBodyAuthority: false,
        gainedBodyAuthority: false,
        editsBodyChanged: false,
        hadPending: false,
      };
  const referenceSnapshot =
    ledger.lastCommittedSnapshot ?? ledger.lastSeenSnapshot;
  const snapshotMismatch =
    referenceSnapshot !== null && !snapshotsEqual(incoming, referenceSnapshot);
  const inFlightRevisionChange =
    ledger.inFlightCount > 0 &&
    ledger.lastSeenUpdatedAt !== null &&
    updatedAt !== ledger.lastSeenUpdatedAt;

  let bumped = signals.hadPending || signals.gainedBodyAuthority;
  if (
    signals.blockIdChanged ||
    signals.lostBodyAuthority ||
    signals.editsBodyChanged ||
    ledger.blockIdConflict ||
    ledger.bodyAuthorityLost ||
    snapshotMismatch ||
    inFlightRevisionChange
  ) {
    if (referenceSnapshot) {
      nextBaseline = referenceSnapshot;
    }
    ledger.uncertain = true;
    ledger.deliveryEpoch += 1;
    bumped = true;
  } else if (ledger.inFlightCount > 0) {
    ledger.deliveryEpoch += 1;
    bumped = true;
  }
  return { nextBaseline, bumped };
}

export function reconcileSameEntryDelivery(
  ledger: EntryWriteLedger,
  {
    incoming,
    savedBaseline,
    blockId,
    editsBody,
    otherBlocks,
    updatedAt,
    hasLocalMarkdownDraft,
  }: {
    incoming: SitePageDraftSnapshot;
    savedBaseline: SitePageDraftSnapshot;
    blockId: string | null;
    editsBody: boolean;
    otherBlocks: number;
    updatedAt: string;
    hasLocalMarkdownDraft: boolean;
  }
): boolean {
  const prevRetainedAbsent = isRetainedTargetAbsent(ledger);
  const signals = applyObservedPropSignals(ledger, {
    blockId,
    editsBody,
    otherBlocks,
    hasLocalMarkdownDraft,
  });
  const retainedAbsentChanged =
    isRetainedTargetAbsent(ledger) !== prevRetainedAbsent;
  if (
    signals.blockIdChanged ||
    signals.lostBodyAuthority ||
    signals.editsBodyChanged ||
    ledger.blockIdConflict ||
    ledger.bodyAuthorityLost ||
    ledger.inFlightCount > 0 ||
    !snapshotsEqual(incoming, savedBaseline)
  ) {
    ledger.uncertain = true;
    ledger.deliveryEpoch += 1;
    return true;
  }
  ledger.lastSeenSnapshot = incoming;
  ledger.lastSeenUpdatedAt = updatedAt;
  return (
    signals.hadPending || signals.gainedBodyAuthority || retainedAbsentChanged
  );
}

export function canExecuteBlockWrite(
  ledger: EntryWriteLedger,
  {
    canWriteBody,
    effectiveBlockId,
    startDeliveryEpoch,
    startTargetGeneration,
  }: {
    canWriteBody: boolean;
    effectiveBlockId: string | null;
    startDeliveryEpoch: number;
    startTargetGeneration: number;
  }
): boolean {
  return (
    canWriteBody &&
    ledger.deliveryEpoch === startDeliveryEpoch &&
    ledger.targetGeneration === startTargetGeneration &&
    !ledger.blockIdConflict &&
    !ledger.bodyAuthorityLost &&
    !ledger.unresolvedBlockCreate &&
    ledger.authoritativeEditsBody &&
    ledger.observedEditsBody &&
    ledger.confirmedBlockId === effectiveBlockId &&
    (ledger.observedBlockId === null ||
      ledger.observedBlockId === effectiveBlockId)
  );
}

export function recordSaveSettlement(
  ledger: EntryWriteLedger,
  snapshot: SitePageDraftSnapshot,
  {
    canWriteBody,
    effectiveBlockId,
    savedBlockId,
    startDeliveryEpoch,
  }: {
    canWriteBody: boolean;
    effectiveBlockId: string | null;
    savedBlockId: string | null | undefined;
    startDeliveryEpoch: number;
  }
): SitePageDraftSnapshot {
  if (savedBlockId) {
    if (
      (ledger.confirmedBlockId && ledger.confirmedBlockId !== savedBlockId) ||
      (ledger.observedBlockId && ledger.observedBlockId !== savedBlockId)
    ) {
      ledger.blockIdConflict = true;
    } else if (!ledger.blockIdConflict && !ledger.bodyAuthorityLost) {
      ledger.confirmedBlockId = savedBlockId;
      ledger.observedBlockId = savedBlockId;
      ledger.unresolvedBlockCreate = false;
    }
  }
  if (canWriteBody && (effectiveBlockId !== null || savedBlockId)) {
    ledger.retainedBlockWriteFailed = false;
  }
  const normalizedSnapshot = normalizeSubmittedSnapshot(snapshot, {
    canWriteBody,
    hasBlock: Boolean(effectiveBlockId || savedBlockId),
  });
  ledger.lastCommittedSnapshot = normalizedSnapshot;
  ledger.lastSeenSnapshot = normalizedSnapshot;
  ledger.uncertain =
    ledger.deliveryEpoch !== startDeliveryEpoch ||
    ledger.unresolvedBlockCreate ||
    ledger.blockIdConflict ||
    ledger.bodyAuthorityLost;
  return normalizedSnapshot;
}

export function buildPendingTargetReconciliation(
  studio: SiteSource,
  entryId: string,
  {
    deliveryEpoch,
    targetGeneration,
    visitId,
  }: { deliveryEpoch: number; targetGeneration: number; visitId: number }
): PendingTargetReconciliation | null {
  const latestEntry = studio.entries.find((item) => item.id === entryId);
  if (!latestEntry) return null;
  const latestBody = sitePageBody(studio.blocks, latestEntry.id);
  const latestEditsBody = siteBodyEditable(
    studio,
    latestEntry.collection_id,
    latestBody
  );
  return {
    deliveryEpoch,
    targetGeneration,
    visitId,
    blockId: latestBody.blockId,
    editsBody: latestEditsBody,
    otherBlocks: latestBody.otherBlocks,
    markdownBlockCount: countMarkdownBlocks(studio.blocks, latestEntry.id),
    snapshot: normalizeSubmittedSnapshot(
      {
        title: latestEntry.title,
        slug: latestEntry.slug,
        summary: latestEntry.summary ?? '',
        markdown: latestBody.markdown,
      },
      { canWriteBody: latestEditsBody, hasBlock: latestBody.blockId !== null }
    ),
    updatedAt: latestEntry.updated_at,
  };
}

export function applyConfirmedReconciliation(
  ledger: EntryWriteLedger,
  pending: PendingTargetReconciliation,
  {
    currentMarkdown,
    currentBaselineMarkdown,
  }: { currentMarkdown: string; currentBaselineMarkdown: string }
): { nextMarkdown: string | null } {
  const hadConfirmedBlock = ledger.confirmedBlockId !== null;
  const wasEditingBody =
    ledger.authoritativeEditsBody || ledger.bodyAuthorityLost;
  const hasModifiedBodyDraft =
    wasEditingBody &&
    currentMarkdown !== currentBaselineMarkdown &&
    (hadConfirmedBlock || currentMarkdown.trim().length > 0);
  let nextMarkdown: string | null = null;
  if (!pending.editsBody) {
    if (hasModifiedBodyDraft) {
      ledger.displacedMarkdownDraft = currentMarkdown;
    }
    nextMarkdown = '';
  } else if (ledger.displacedMarkdownDraft !== null) {
    nextMarkdown = ledger.displacedMarkdownDraft;
    ledger.displacedMarkdownDraft = null;
  } else if (!wasEditingBody) {
    nextMarkdown = pending.snapshot.markdown;
  }

  ledger.confirmedBlockId = pending.editsBody ? pending.blockId : null;
  ledger.observedBlockId = pending.blockId;
  ledger.authoritativeEditsBody = pending.editsBody;
  ledger.observedEditsBody = pending.editsBody;
  ledger.observedOtherBlocks = pending.otherBlocks;
  ledger.hadBodyAuthority = pending.editsBody || pending.blockId !== null;
  ledger.blockIdConflict = false;
  ledger.unresolvedBlockCreate = false;
  ledger.bodyAuthorityLost = false;
  ledger.bodyAuthorityGained = false;
  ledger.retainedBlockWriteFailed = false;
  ledger.pendingReconciliation = null;
  ledger.targetGeneration += 1;
  ledger.lastSeenSnapshot = pending.snapshot;
  ledger.lastSeenUpdatedAt = pending.updatedAt;
  ledger.uncertain = true;
  return { nextMarkdown };
}

export function normalizeSubmittedSnapshot(
  snapshot: SitePageDraftSnapshot,
  options: { canWriteBody: boolean; hasBlock: boolean }
): SitePageDraftSnapshot {
  let normalizedMarkdown = '';
  if (
    options.canWriteBody &&
    (options.hasBlock || snapshot.markdown.trim().length > 0)
  ) {
    normalizedMarkdown = snapshot.markdown;
  }
  return {
    title: snapshot.title.trim(),
    slug: snapshot.slug.trim(),
    summary: snapshot.summary.trim(),
    markdown: normalizedMarkdown,
  };
}

export function getHttpErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && Number.isInteger(status) ? status : null;
}

/**
 * Only documented pre-insert 4xx refusals confirm that the server rejected
 * the block POST before inserting a row. Timeouts, 429, 499, 5xx and unknown
 * errors leave creation outcome ambiguous.
 */
export function isDefinitivePreInsertRefusal(error: unknown): boolean {
  const status = getHttpErrorStatus(error);
  return status !== null && DEFINITIVE_PRE_INSERT_STATUSES.has(status);
}

export function countMarkdownBlocks(
  blocks: SiteSource['blocks'],
  entryId: string
): number {
  return blocks.filter(
    (block) =>
      block.entry_id === entryId &&
      block.block_type === 'markdown' &&
      Boolean(block.content) &&
      typeof block.content === 'object' &&
      !Array.isArray(block.content) &&
      typeof (block.content as Record<string, unknown>).markdown === 'string'
  ).length;
}

export function isRetainedTargetAbsent(
  ledger: EntryWriteLedger | undefined
): boolean {
  return Boolean(
    ledger &&
      ledger.retainedBlockWriteFailed &&
      ledger.confirmedBlockId !== null &&
      ledger.observedBlockId === null
  );
}

export function needsTargetReconciliation(
  ledger: EntryWriteLedger | undefined
): boolean {
  return Boolean(
    ledger &&
      (ledger.blockIdConflict ||
        ledger.unresolvedBlockCreate ||
        ledger.bodyAuthorityLost ||
        ledger.bodyAuthorityGained ||
        isRetainedTargetAbsent(ledger))
  );
}
