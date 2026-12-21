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
  unresolvedBlockCreate: boolean;
  blockIdConflict: boolean;
  bodyAuthorityLost: boolean;
  hadBodyAuthority: boolean;
  authoritativeEditsBody: boolean;
  observedEditsBody: boolean;
  observedOtherBlocks: number;
  confirmedBlockId: string | null;
  observedBlockId: string | null;
  pendingReconciliation: PendingTargetReconciliation | null;
  lastCommittedSnapshot: SitePageDraftSnapshot | null;
  lastSeenSnapshot: SitePageDraftSnapshot | null;
  lastSeenUpdatedAt: string | null;
}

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
    unresolvedBlockCreate: false,
    blockIdConflict: false,
    bodyAuthorityLost: false,
    hadBodyAuthority: editsBody || blockId !== null,
    authoritativeEditsBody: editsBody,
    observedEditsBody: editsBody,
    observedOtherBlocks: otherBlocks,
    confirmedBlockId: editsBody ? blockId : null,
    observedBlockId: blockId,
    pendingReconciliation: null,
    lastCommittedSnapshot: null,
    lastSeenSnapshot: seenSnapshot ?? null,
    lastSeenUpdatedAt: seenUpdatedAt ?? null,
  };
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
  const blockIdChanged =
    blockId !== null && blockId !== ledger.confirmedBlockId;
  const lostBodyAuthority =
    !editsBody &&
    (ledger.hadBodyAuthority ||
      ledger.authoritativeEditsBody ||
      ledger.confirmedBlockId !== null ||
      ledger.unresolvedBlockCreate ||
      hasLocalMarkdownDraft);
  const editsBodyChanged = editsBody !== ledger.authoritativeEditsBody;

  ledger.observedBlockId = blockId;
  ledger.observedEditsBody = editsBody;
  ledger.observedOtherBlocks = otherBlocks;
  ledger.pendingReconciliation = null;

  if (blockIdChanged) {
    ledger.blockIdConflict = true;
  }
  if (lostBodyAuthority) {
    ledger.bodyAuthorityLost = true;
    ledger.authoritativeEditsBody = false;
  }

  return { blockIdChanged, lostBodyAuthority, editsBodyChanged };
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
        editsBodyChanged: false,
      };
  const referenceSnapshot =
    ledger.lastCommittedSnapshot ?? ledger.lastSeenSnapshot;
  const snapshotMismatch =
    referenceSnapshot !== null && !snapshotsEqual(incoming, referenceSnapshot);
  const inFlightRevisionChange =
    ledger.inFlightCount > 0 &&
    ledger.lastSeenUpdatedAt !== null &&
    updatedAt !== ledger.lastSeenUpdatedAt;

  let bumped = false;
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
  const signals = applyObservedPropSignals(ledger, {
    blockId,
    editsBody,
    otherBlocks,
    hasLocalMarkdownDraft,
  });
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
  return false;
}

export function canExecuteBlockWrite(
  ledger: EntryWriteLedger,
  {
    canWriteBody,
    effectiveBlockId,
    startDeliveryEpoch,
  }: {
    canWriteBody: boolean;
    effectiveBlockId: string | null;
    startDeliveryEpoch: number;
  }
): boolean {
  return (
    canWriteBody &&
    ledger.deliveryEpoch === startDeliveryEpoch &&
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
  deliveryEpoch: number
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
  pending: PendingTargetReconciliation
) {
  ledger.confirmedBlockId = pending.editsBody ? pending.blockId : null;
  ledger.observedBlockId = pending.blockId;
  ledger.authoritativeEditsBody = pending.editsBody;
  ledger.observedEditsBody = pending.editsBody;
  ledger.observedOtherBlocks = pending.otherBlocks;
  ledger.hadBodyAuthority = pending.editsBody || pending.blockId !== null;
  ledger.blockIdConflict = false;
  ledger.unresolvedBlockCreate = false;
  ledger.bodyAuthorityLost = false;
  ledger.pendingReconciliation = null;
  ledger.lastSeenSnapshot = pending.snapshot;
  ledger.lastSeenUpdatedAt = pending.updatedAt;
  ledger.uncertain = true;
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
 * Only definitive 4xx refusals (excluding 408 timeout and 429 rate-limit)
 * confirm that the server rejected the block POST before inserting a row.
 */
export function isDefinitivePreInsertRefusal(error: unknown): boolean {
  const status = getHttpErrorStatus(error);
  return (
    status !== null &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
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

export function needsTargetReconciliation(
  ledger: EntryWriteLedger | undefined
): boolean {
  return Boolean(
    ledger &&
      (ledger.blockIdConflict ||
        ledger.unresolvedBlockCreate ||
        ledger.bodyAuthorityLost)
  );
}
