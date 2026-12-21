'use client';

import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { WikiMarkdownEditor } from '@tuturuuu/ui/wiki/wiki-markdown-editor';
import {
  guardWikiLinkClick,
  useWikiUnsavedGuard,
  WikiUnsavedChangesDialog,
} from '@tuturuuu/ui/wiki/wiki-unsaved-guard';
import { useTranslations } from 'next-intl';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useRouter } from '@/i18n/routing';
import {
  SITE_SLUG_MAX,
  type SiteImage,
  type SitePage,
  type SitePageBody,
} from '@/lib/site/site-model';
import { loadSite } from './site-actions';
import { siteHref } from './site-href';
import {
  applyConfirmedReconciliation,
  applyObservedPropSignals,
  buildPendingTargetReconciliation,
  createEntryWriteLedger,
  type EntryWriteLedger,
  getEntryKey,
  needsTargetReconciliation,
  reconcileEntrySwitch,
  reconcileSameEntryDelivery,
  type SitePageDraftSnapshot,
  snapshotsEqual,
} from './site-page-editor-ledger';
import {
  executeSitePageSave,
  type SitePageSaveAttempt,
} from './site-page-editor-save';
import { SitePageMedia } from './site-page-media';
import { SitePageReconcileBanner } from './site-page-reconcile-banner';
import { SiteStatusBadge } from './site-status-badge';

const noPageLinks = () => '#';

function keepIfEdited(current: string, submitted: string, normalized: string) {
  return current === submitted ? normalized : current;
}

export function SitePageEditor({
  wsId,
  ws,
  page,
  section,
  body,
  editsBody,
  images,
  collectionType,
  siteEditorHref,
}: {
  wsId: string;
  ws: string;
  page: SitePage;
  section: { id: string; title: string };
  body: SitePageBody;
  /** False for pages whose content only the site's own editor writes. */
  editsBody: boolean;
  images: SiteImage[];
  collectionType: string;
  siteEditorHref: string | null;
}) {
  const t = useTranslations('wiki.site');
  const tEditor = useTranslations('wiki.page_editor');
  const router = useRouter();
  const initialSnapshot: SitePageDraftSnapshot = {
    title: page.title,
    slug: page.slug,
    summary: page.summary,
    markdown: body.markdown,
  };
  const activeEntryKey = getEntryKey(wsId, page.id);
  const [title, setTitle] = useState(page.title);
  const [slug, setSlug] = useState(page.slug);
  const [summary, setSummary] = useState(page.summary);
  const [markdown, setMarkdown] = useState(body.markdown);
  const [syncedEntryKey, setSyncedEntryKey] = useState(activeEntryKey);
  const [savedBaseline, setSavedBaseline] = useState(initialSnapshot);
  const [, setLedgerVersion] = useState(0);
  const ledgerRef = useRef<Map<string, EntryWriteLedger>>(new Map());
  const activeEntryKeyRef = useRef(activeEntryKey);
  activeEntryKeyRef.current = activeEntryKey;
  const markdownRef = useRef(markdown);
  markdownRef.current = markdown;
  const lastReconciledPageRef = useRef(page);
  const lastReconciledBodyRef = useRef(body);
  const lastReconciledEditsBodyRef = useRef(editsBody);
  const lastReconciledSnapshotRef = useRef(initialSnapshot);
  const lastReconciledUpdatedAtRef = useRef(page.updatedAt);

  const bumpLedger = () => setLedgerVersion((version) => version + 1);

  const ensureLedger = (
    key: string,
    initialBlockId: string | null,
    initialEditsBody: boolean,
    initialOtherBlocks: number,
    seenSnapshot?: SitePageDraftSnapshot,
    seenUpdatedAt?: string
  ) => {
    let ledger = ledgerRef.current.get(key);
    if (!ledger) {
      ledger = createEntryWriteLedger({
        blockId: initialBlockId,
        editsBody: initialEditsBody,
        otherBlocks: initialOtherBlocks,
        seenSnapshot,
        seenUpdatedAt,
      });
      ledgerRef.current.set(key, ledger);
    } else {
      if (seenSnapshot && !ledger.lastSeenSnapshot) {
        ledger.lastSeenSnapshot = seenSnapshot;
      }
      if (seenUpdatedAt && !ledger.lastSeenUpdatedAt) {
        ledger.lastSeenUpdatedAt = seenUpdatedAt;
      }
    }
    return ledger;
  };

  useEffect(() => {
    const incoming: SitePageDraftSnapshot = {
      title: page.title,
      slug: page.slug,
      summary: page.summary,
      markdown: body.markdown,
    };
    const isExistingLedger = ledgerRef.current.has(activeEntryKey);
    const ledger = ensureLedger(
      activeEntryKey,
      body.blockId,
      editsBody,
      body.otherBlocks,
      incoming,
      page.updatedAt
    );

    if (syncedEntryKey !== activeEntryKey) {
      const { nextBaseline, bumped } = reconcileEntrySwitch(ledger, {
        isExistingLedger,
        incoming,
        blockId: body.blockId,
        editsBody,
        otherBlocks: body.otherBlocks,
        updatedAt: page.updatedAt,
      });
      if (bumped) bumpLedger();
      lastReconciledPageRef.current = page;
      lastReconciledBodyRef.current = body;
      lastReconciledEditsBodyRef.current = editsBody;
      lastReconciledSnapshotRef.current = incoming;
      lastReconciledUpdatedAtRef.current = page.updatedAt;
      setSyncedEntryKey(activeEntryKey);
      setSavedBaseline(nextBaseline);
      setTitle(incoming.title);
      setSlug(incoming.slug);
      setSummary(incoming.summary);
      setMarkdown(incoming.markdown);
      return;
    }

    const propsDelivered =
      page !== lastReconciledPageRef.current ||
      body !== lastReconciledBodyRef.current ||
      body.blockId !== lastReconciledBodyRef.current.blockId ||
      body.otherBlocks !== lastReconciledBodyRef.current.otherBlocks ||
      editsBody !== lastReconciledEditsBodyRef.current ||
      page.updatedAt !== lastReconciledUpdatedAtRef.current ||
      !snapshotsEqual(lastReconciledSnapshotRef.current, incoming);
    if (!propsDelivered) return;

    lastReconciledPageRef.current = page;
    lastReconciledBodyRef.current = body;
    lastReconciledEditsBodyRef.current = editsBody;
    lastReconciledSnapshotRef.current = incoming;
    lastReconciledUpdatedAtRef.current = page.updatedAt;

    if (
      reconcileSameEntryDelivery(ledger, {
        incoming,
        savedBaseline,
        blockId: body.blockId,
        editsBody,
        otherBlocks: body.otherBlocks,
        updatedAt: page.updatedAt,
        hasLocalMarkdownDraft: markdownRef.current.trim().length > 0,
      })
    ) {
      bumpLedger();
    }
  }, [activeEntryKey, body, editsBody, page, savedBaseline, syncedEntryKey]);

  const activeLedger = ledgerRef.current.get(activeEntryKey);
  const saveUncertain = activeLedger?.uncertain ?? false;
  const isCurrentEntrySaving = (activeLedger?.inFlightCount ?? 0) > 0;
  const isCurrentEntryReconciling = activeLedger?.reconciling ?? false;
  const busy = isCurrentEntrySaving || isCurrentEntryReconciling;
  const reconciliationNeeded = needsTargetReconciliation(activeLedger);
  const validPendingReconciliation =
    activeLedger?.pendingReconciliation &&
    activeLedger.pendingReconciliation.deliveryEpoch ===
      activeLedger.deliveryEpoch
      ? activeLedger.pendingReconciliation
      : null;
  const showBodyEditor = activeLedger
    ? activeLedger.authoritativeEditsBody && !activeLedger.bodyAuthorityLost
    : editsBody;
  const effectiveOtherBlocks = activeLedger
    ? activeLedger.observedOtherBlocks
    : body.otherBlocks;

  const fieldsDirty =
    title !== savedBaseline.title ||
    slug !== savedBaseline.slug ||
    summary !== savedBaseline.summary ||
    (showBodyEditor && markdown !== savedBaseline.markdown);
  const dirty = fieldsDirty || saveUncertain || reconciliationNeeded;
  const valid = Boolean(title.trim() && slug.trim());

  const save = useMutation({
    mutationFn: (attempt: SitePageSaveAttempt) => {
      const ledger = ensureLedger(
        attempt.entryKey,
        attempt.blockId,
        attempt.startEditsBody,
        attempt.otherBlocks
      );
      return executeSitePageSave(ledger, attempt, {
        bumpLedger,
        isActiveEntry: (entryKey) => activeEntryKeyRef.current === entryKey,
        refreshActiveRoute: () => router.refresh(),
        onSettledSnapshot: (submitted, normalized) => {
          setSavedBaseline(normalized);
          setTitle((c) => keepIfEdited(c, submitted.title, normalized.title));
          setSlug((c) => keepIfEdited(c, submitted.slug, normalized.slug));
          setSummary((c) =>
            keepIfEdited(c, submitted.summary, normalized.summary)
          );
          setMarkdown((c) =>
            keepIfEdited(c, submitted.markdown, normalized.markdown)
          );
        },
      });
    },
    onSuccess: ({ entryKey, publish }) => {
      if (activeEntryKeyRef.current !== entryKey) return;
      toast.success(t(publish ? 'published' : 'saved'));
      router.refresh();
    },
    onError: (_error, { entryKey }) => {
      if (activeEntryKeyRef.current !== entryKey) return;
      toast.error(t('save_failed'));
    },
  });

  const unsavedGuard = useWikiUnsavedGuard({ dirty: dirty || busy });

  const reloadLatestTarget = async () => {
    const ledger = ensureLedger(
      activeEntryKey,
      body.blockId,
      editsBody,
      body.otherBlocks
    );
    if (ledger.inFlightCount > 0 || ledger.reconciling) return;
    const requestEntryKey = activeEntryKey;
    const requestEpoch = ledger.deliveryEpoch;
    ledger.reconciling = true;
    bumpLedger();
    try {
      const studio = await loadSite(wsId);
      const pending = buildPendingTargetReconciliation(
        studio,
        page.id,
        requestEpoch
      );
      if (!pending) throw new Error('site_page_not_found');
      const currentLedger = ledgerRef.current.get(requestEntryKey);
      if (
        currentLedger &&
        currentLedger.deliveryEpoch === requestEpoch &&
        currentLedger.inFlightCount === 0
      ) {
        currentLedger.pendingReconciliation = pending;
      }
    } catch {
      if (activeEntryKeyRef.current === requestEntryKey) {
        toast.error(t('save_failed'));
      }
    } finally {
      const currentLedger = ledgerRef.current.get(requestEntryKey);
      if (currentLedger) {
        currentLedger.reconciling = false;
        bumpLedger();
      }
    }
  };

  const confirmLatestTarget = () => {
    const ledger = ledgerRef.current.get(activeEntryKey);
    if (
      !ledger ||
      ledger.inFlightCount > 0 ||
      ledger.reconciling ||
      !ledger.pendingReconciliation ||
      ledger.pendingReconciliation.deliveryEpoch !== ledger.deliveryEpoch
    ) {
      return;
    }
    const pending = ledger.pendingReconciliation;
    applyConfirmedReconciliation(ledger, pending);
    setSavedBaseline(pending.snapshot);
    bumpLedger();
    router.refresh();
  };

  const startSave = (publish: boolean) => {
    const ledger = ensureLedger(
      activeEntryKey,
      body.blockId,
      editsBody,
      body.otherBlocks
    );
    if (ledger.inFlightCount > 0 || ledger.reconciling) return;
    if (
      body !== lastReconciledBodyRef.current ||
      editsBody !== lastReconciledEditsBodyRef.current
    ) {
      applyObservedPropSignals(ledger, {
        blockId: body.blockId,
        editsBody,
        otherBlocks: body.otherBlocks,
        hasLocalMarkdownDraft: markdown.trim().length > 0,
      });
    }
    const startDeliveryEpoch = ledger.deliveryEpoch;
    ledger.inFlightCount += 1;
    bumpLedger();
    const startEditsBody =
      syncedEntryKey === activeEntryKey
        ? ledger.authoritativeEditsBody
        : editsBody;
    let entryBlockId: string | null = null;
    if (syncedEntryKey === activeEntryKey) {
      entryBlockId = ledger.confirmedBlockId;
    } else if (editsBody) {
      entryBlockId = body.blockId;
    }
    save.mutate({
      targetWsId: wsId,
      entryKey: activeEntryKey,
      entryId: page.id,
      publish,
      snapshot: { title, slug, summary, markdown },
      shouldSave: dirty,
      blockId: startEditsBody ? entryBlockId : null,
      startEditsBody,
      otherBlocks: ledger.observedOtherBlocks,
      startDeliveryEpoch,
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && dirty && !busy) {
      startSave(false);
    }
  };

  return (
    <form
      className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 md:px-8"
      onSubmit={submit}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button asChild size="icon" variant="ghost">
            <Link
              aria-label={t('back_to', { section: section.title })}
              href={siteHref(ws).base}
              onClick={(event) => {
                guardWikiLinkClick(event, () => router.push(siteHref(ws).base));
              }}
            >
              <ArrowLeft aria-hidden />
            </Link>
          </Button>
          <h1 className="truncate font-semibold text-xl tracking-tight">
            {page.title}
          </h1>
          <SiteStatusBadge status={page.status} />
          {dirty && <Badge variant="warning">{t('unsaved')}</Badge>}
        </div>
        <div className="flex gap-2">
          <Button
            disabled={!valid || !dirty || busy}
            type="submit"
            variant="outline"
          >
            {t('save')}
          </Button>
          <Button
            disabled={!valid || busy}
            onClick={() => startSave(true)}
            type="button"
          >
            {dirty ? t('save_and_publish') : t('publish')}
          </Button>
        </div>
      </div>
      {reconciliationNeeded && (
        <SitePageReconcileBanner
          disabled={busy}
          onConfirm={confirmLatestTarget}
          onReload={reloadLatestTarget}
          pending={validPendingReconciliation}
        />
      )}
      {(!showBodyEditor || effectiveOtherBlocks > 0) && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          {showBodyEditor
            ? t('structured_content', { count: effectiveOtherBlocks })
            : t('site_content')}
          {siteEditorHref && (
            <a
              className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
              href={siteEditorHref}
              rel="noopener"
              target="_blank"
            >
              {t('open_site_editor')}
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          )}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="site-page-title">{t('title_label')}</Label>
          <Input
            id="site-page-title"
            maxLength={160}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('title_placeholder')}
            required
            value={title}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="site-page-slug">{t('slug_label')}</Label>
          <Input
            id="site-page-slug"
            maxLength={SITE_SLUG_MAX}
            onChange={(event) => setSlug(event.target.value.toLowerCase())}
            placeholder={t('slug_placeholder')}
            required
            value={slug}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="site-page-summary">{t('summary_label')}</Label>
        <Textarea
          id="site-page-summary"
          maxLength={1000}
          onChange={(event) => setSummary(event.target.value)}
          placeholder={t('summary_placeholder')}
          rows={2}
          value={summary}
        />
      </div>
      {showBodyEditor && (
        <>
          <WikiMarkdownEditor
            hrefForPage={noPageLinks}
            internalPrefixes={[]}
            onChange={setMarkdown}
            spaceSlug={section.id}
            value={markdown}
          />
          <SitePageMedia
            collectionType={collectionType}
            images={images}
            page={page}
            wsId={wsId}
          />
        </>
      )}
      <WikiUnsavedChangesDialog
        cancelLabel={tEditor('keep_editing')}
        description={tEditor('discard_description')}
        discardLabel={tEditor('discard_confirm')}
        onCancel={unsavedGuard.cancel}
        onDiscard={unsavedGuard.discard}
        open={unsavedGuard.open}
        title={tEditor('discard_title')}
      />
    </form>
  );
}
