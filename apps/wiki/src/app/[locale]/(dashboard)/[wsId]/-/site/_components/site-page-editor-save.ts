import type { SitePageBody } from '@/lib/site/site-model';
import { publishSitePage, saveSitePage } from './site-actions';
import {
  canExecuteBlockWrite,
  type EntryWriteLedger,
  isDefinitivePreInsertRefusal,
  recordSaveSettlement,
  type SitePageDraftSnapshot,
} from './site-page-editor-ledger';

export interface SitePageSaveAttempt {
  targetWsId: string;
  entryKey: string;
  entryId: string;
  publish: boolean;
  snapshot: SitePageDraftSnapshot;
  shouldSave: boolean;
  blockId: string | null;
  startEditsBody: boolean;
  otherBlocks: number;
  startDeliveryEpoch: number;
  startTargetGeneration: number;
}

export interface SitePageSaveCallbacks {
  bumpLedger: () => void;
  isActiveEntry: (entryKey: string) => boolean;
  refreshActiveRoute: () => void;
  onSettledSnapshot: (
    submitted: SitePageDraftSnapshot,
    normalized: SitePageDraftSnapshot,
    wroteBody: boolean
  ) => void;
}

export async function executeSitePageSave(
  ledger: EntryWriteLedger,
  attempt: SitePageSaveAttempt,
  callbacks: SitePageSaveCallbacks
): Promise<{ entryKey: string; publish: boolean }> {
  const {
    targetWsId,
    entryKey,
    entryId,
    publish,
    snapshot,
    shouldSave,
    blockId,
    startEditsBody,
    otherBlocks,
    startDeliveryEpoch,
    startTargetGeneration,
  } = attempt;

  const failClosed = (reason: string) => {
    ledger.uncertain = true;
    callbacks.bumpLedger();
    if (callbacks.isActiveEntry(entryKey)) {
      callbacks.refreshActiveRoute();
    }
    return new Error(reason);
  };

  try {
    if (ledger.bodyAuthorityLost) {
      throw failClosed('body_authority_lost');
    }
    if (
      ledger.blockIdConflict ||
      (blockId !== null &&
        ledger.confirmedBlockId !== null &&
        blockId !== ledger.confirmedBlockId)
    ) {
      ledger.blockIdConflict = true;
      throw failClosed('block_id_conflict');
    }
    if (ledger.unresolvedBlockCreate) {
      throw failClosed('unresolved_block_create');
    }

    const canWriteBody =
      startEditsBody &&
      ledger.authoritativeEditsBody &&
      ledger.observedEditsBody &&
      !ledger.bodyAuthorityLost;
    const effectiveBlockId = canWriteBody
      ? (blockId ?? ledger.confirmedBlockId)
      : null;

    if (shouldSave) {
      const creatingBlock =
        canWriteBody &&
        !effectiveBlockId &&
        snapshot.markdown.trim().length > 0;
      const willWriteBody =
        canWriteBody &&
        (effectiveBlockId !== null || snapshot.markdown.trim().length > 0);
      const fields = {
        title: snapshot.title.trim(),
        slug: snapshot.slug.trim(),
        summary: snapshot.summary.trim(),
      };
      const nextBody: SitePageBody = willWriteBody
        ? {
            blockId: effectiveBlockId,
            markdown: snapshot.markdown,
            otherBlocks,
          }
        : { blockId: null, markdown: '', otherBlocks };

      let blockUpdateStarted = false;
      let blockCreateStarted = false;
      const beforeBlockWrite = () => {
        if (
          !canExecuteBlockWrite(ledger, {
            canWriteBody,
            effectiveBlockId,
            startDeliveryEpoch,
            startTargetGeneration,
          })
        ) {
          throw failClosed('site_page_conflict');
        }
        if (effectiveBlockId !== null) {
          blockUpdateStarted = true;
        }
      };

      let saved: { blockId: string | null } | undefined;
      try {
        saved = willWriteBody
          ? await saveSitePage(targetWsId, entryId, fields, nextBody, {
              editsBody: true,
              beforeBlockWrite,
              ...(creatingBlock
                ? {
                    onBlockCreateStart: () => {
                      blockCreateStarted = true;
                      ledger.unresolvedBlockCreate = true;
                    },
                  }
                : {}),
            })
          : await saveSitePage(targetWsId, entryId, fields, nextBody);
      } catch (error) {
        if (blockUpdateStarted) {
          ledger.retainedBlockWriteFailed = true;
        }
        if (blockCreateStarted && isDefinitivePreInsertRefusal(error)) {
          ledger.unresolvedBlockCreate = false;
        }
        ledger.uncertain = true;
        callbacks.bumpLedger();
        throw error;
      }

      const normalized = recordSaveSettlement(ledger, snapshot, {
        canWriteBody,
        effectiveBlockId,
        savedBlockId: saved?.blockId,
        startDeliveryEpoch,
      });
      if (callbacks.isActiveEntry(entryKey)) {
        callbacks.onSettledSnapshot(snapshot, normalized, canWriteBody);
      }
      callbacks.bumpLedger();
    }

    if (publish) {
      if (
        ledger.uncertain ||
        ledger.unresolvedBlockCreate ||
        ledger.blockIdConflict ||
        ledger.bodyAuthorityLost ||
        ledger.deliveryEpoch !== startDeliveryEpoch
      ) {
        ledger.uncertain = true;
        callbacks.bumpLedger();
        throw new Error('site_page_conflict');
      }
      try {
        await publishSitePage(targetWsId, entryId, true);
      } catch (error) {
        if (ledger.deliveryEpoch !== startDeliveryEpoch) {
          ledger.uncertain = true;
          callbacks.bumpLedger();
        }
        throw error;
      }
      if (ledger.deliveryEpoch !== startDeliveryEpoch) {
        ledger.uncertain = true;
        callbacks.bumpLedger();
      }
    }

    return { entryKey, publish };
  } finally {
    ledger.inFlightCount = Math.max(0, ledger.inFlightCount - 1);
    callbacks.bumpLedger();
  }
}
