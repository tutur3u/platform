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
import { publishSitePage, saveSitePage } from './site-actions';
import { siteHref } from './site-href';
import { SitePageMedia } from './site-page-media';
import { SiteStatusBadge } from './site-status-badge';

const noPageLinks = () => '#';

interface SitePageDraftSnapshot {
  title: string;
  slug: string;
  summary: string;
  markdown: string;
}

interface EntryWriteLedger {
  inFlightCount: number;
  uncertain: boolean;
  deliveryEpoch: number;
  unresolvedBlockCreate: boolean;
  blockIdConflict: boolean;
  lastCommittedSnapshot: SitePageDraftSnapshot | null;
  lastSeenSnapshot: SitePageDraftSnapshot | null;
  lastSeenUpdatedAt: string | null;
  persistedBlockId: string | null;
}

function getEntryKey(wsId: string, entryId: string) {
  return `${wsId}:${entryId}`;
}

function snapshotsEqual(a: SitePageDraftSnapshot, b: SitePageDraftSnapshot) {
  return (
    a.title === b.title &&
    a.slug === b.slug &&
    a.summary === b.summary &&
    a.markdown === b.markdown
  );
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
  const lastReconciledPageRef = useRef(page);
  const lastReconciledBodyRef = useRef(body);
  const lastReconciledSnapshotRef = useRef(initialSnapshot);
  const lastReconciledUpdatedAtRef = useRef(page.updatedAt);

  const bumpLedger = () => setLedgerVersion((version) => version + 1);

  const ensureLedger = (
    key: string,
    initialBlockId: string | null,
    seenSnapshot?: SitePageDraftSnapshot,
    seenUpdatedAt?: string
  ) => {
    let ledger = ledgerRef.current.get(key);
    if (!ledger) {
      ledger = {
        inFlightCount: 0,
        uncertain: false,
        deliveryEpoch: 0,
        unresolvedBlockCreate: false,
        blockIdConflict: false,
        lastCommittedSnapshot: null,
        lastSeenSnapshot: seenSnapshot ?? null,
        lastSeenUpdatedAt: seenUpdatedAt ?? null,
        persistedBlockId: initialBlockId,
      };
      ledgerRef.current.set(key, ledger);
    } else {
      if (initialBlockId && !ledger.persistedBlockId) {
        ledger.persistedBlockId = initialBlockId;
      }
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
    const ledger = ensureLedger(
      activeEntryKey,
      body.blockId,
      incoming,
      page.updatedAt
    );
    const blockIdChanged =
      body.blockId !== null &&
      ledger.persistedBlockId !== null &&
      body.blockId !== ledger.persistedBlockId;
    if (blockIdChanged) {
      ledger.blockIdConflict = true;
    }
    if (syncedEntryKey !== activeEntryKey) {
      let nextBaseline = incoming;
      if (body.blockId) {
        if (!ledger.persistedBlockId) {
          ledger.persistedBlockId = body.blockId;
        }
        if (!blockIdChanged) {
          ledger.unresolvedBlockCreate = false;
        }
      }
      const referenceSnapshot =
        ledger.lastCommittedSnapshot ?? ledger.lastSeenSnapshot;
      const snapshotMismatch =
        referenceSnapshot !== null &&
        !snapshotsEqual(incoming, referenceSnapshot);
      const inFlightRevisionChange =
        ledger.inFlightCount > 0 &&
        ledger.lastSeenUpdatedAt !== null &&
        page.updatedAt !== ledger.lastSeenUpdatedAt;
      if (
        blockIdChanged ||
        ledger.blockIdConflict ||
        snapshotMismatch ||
        inFlightRevisionChange
      ) {
        if (referenceSnapshot) {
          nextBaseline = referenceSnapshot;
        }
        ledger.uncertain = true;
        ledger.deliveryEpoch += 1;
        bumpLedger();
      } else if (ledger.inFlightCount > 0) {
        ledger.deliveryEpoch += 1;
        bumpLedger();
      }
      lastReconciledPageRef.current = page;
      lastReconciledBodyRef.current = body;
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
    if (body.blockId) {
      if (!ledger.persistedBlockId) {
        ledger.persistedBlockId = body.blockId;
      }
      if (!blockIdChanged) {
        ledger.unresolvedBlockCreate = false;
      }
    }
    const propsDelivered =
      page !== lastReconciledPageRef.current ||
      body !== lastReconciledBodyRef.current ||
      body.blockId !== lastReconciledBodyRef.current.blockId ||
      page.updatedAt !== lastReconciledUpdatedAtRef.current ||
      !snapshotsEqual(lastReconciledSnapshotRef.current, incoming);
    if (!propsDelivered) {
      return;
    }
    lastReconciledPageRef.current = page;
    lastReconciledBodyRef.current = body;
    lastReconciledSnapshotRef.current = incoming;
    lastReconciledUpdatedAtRef.current = page.updatedAt;
    if (
      blockIdChanged ||
      ledger.blockIdConflict ||
      ledger.inFlightCount > 0 ||
      !snapshotsEqual(incoming, savedBaseline)
    ) {
      ledger.uncertain = true;
      ledger.deliveryEpoch += 1;
      bumpLedger();
    } else {
      ledger.lastSeenSnapshot = incoming;
      ledger.lastSeenUpdatedAt = page.updatedAt;
    }
  }, [activeEntryKey, body, page, savedBaseline, syncedEntryKey]);

  const activeLedger = ledgerRef.current.get(activeEntryKey);
  const saveUncertain = activeLedger?.uncertain ?? false;
  const isCurrentEntrySaving = (activeLedger?.inFlightCount ?? 0) > 0;

  const fieldsDirty =
    title !== savedBaseline.title ||
    slug !== savedBaseline.slug ||
    summary !== savedBaseline.summary ||
    markdown !== savedBaseline.markdown;
  const dirty = fieldsDirty || saveUncertain;
  const valid = Boolean(title.trim() && slug.trim());

  const save = useMutation({
    mutationFn: async ({
      targetWsId,
      entryKey,
      entryId,
      publish,
      snapshot,
      shouldSave,
      blockId,
      otherBlocks,
      startDeliveryEpoch,
    }: {
      targetWsId: string;
      entryKey: string;
      entryId: string;
      publish: boolean;
      snapshot: SitePageDraftSnapshot;
      shouldSave: boolean;
      blockId: string | null;
      otherBlocks: number;
      startDeliveryEpoch: number;
    }) => {
      const ledger = ensureLedger(entryKey, blockId);
      try {
        if (
          ledger.blockIdConflict ||
          (blockId !== null &&
            ledger.persistedBlockId !== null &&
            blockId !== ledger.persistedBlockId)
        ) {
          ledger.blockIdConflict = true;
          ledger.uncertain = true;
          bumpLedger();
          if (activeEntryKeyRef.current === entryKey) {
            router.refresh();
          }
          throw new Error('block_id_conflict');
        }
        const effectiveBlockId = blockId ?? ledger.persistedBlockId;
        if (ledger.unresolvedBlockCreate && !effectiveBlockId) {
          ledger.uncertain = true;
          bumpLedger();
          if (activeEntryKeyRef.current === entryKey) {
            router.refresh();
          }
          throw new Error('unresolved_block_create');
        }
        if (shouldSave) {
          const creatingBlock =
            !effectiveBlockId && snapshot.markdown.trim().length > 0;
          const fields = {
            title: snapshot.title.trim(),
            slug: snapshot.slug.trim(),
            summary: snapshot.summary.trim(),
          };
          const nextBody = {
            blockId: effectiveBlockId,
            markdown: snapshot.markdown,
            otherBlocks,
          };
          let saved: { blockId: string | null } | undefined;
          try {
            saved = creatingBlock
              ? await saveSitePage(targetWsId, entryId, fields, nextBody, {
                  onBlockCreateStart: () => {
                    ledger.unresolvedBlockCreate = true;
                  },
                })
              : await saveSitePage(targetWsId, entryId, fields, nextBody);
          } catch (error) {
            ledger.uncertain = true;
            bumpLedger();
            throw error;
          }
          if (saved?.blockId) {
            if (
              ledger.persistedBlockId &&
              ledger.persistedBlockId !== saved.blockId
            ) {
              ledger.blockIdConflict = true;
            } else {
              ledger.persistedBlockId = saved.blockId;
              ledger.unresolvedBlockCreate = false;
            }
          }
          ledger.lastCommittedSnapshot = snapshot;
          ledger.lastSeenSnapshot = snapshot;
          if (
            ledger.deliveryEpoch === startDeliveryEpoch &&
            !ledger.unresolvedBlockCreate &&
            !ledger.blockIdConflict
          ) {
            ledger.uncertain = false;
          } else {
            ledger.uncertain = true;
          }
          if (activeEntryKeyRef.current === entryKey) {
            setSavedBaseline(snapshot);
          }
          bumpLedger();
        }
        if (publish) {
          if (
            ledger.uncertain ||
            ledger.unresolvedBlockCreate ||
            ledger.blockIdConflict ||
            ledger.deliveryEpoch !== startDeliveryEpoch
          ) {
            ledger.uncertain = true;
            bumpLedger();
            throw new Error('site_page_conflict');
          }
          try {
            await publishSitePage(targetWsId, entryId, true);
          } catch (error) {
            if (ledger.deliveryEpoch !== startDeliveryEpoch) {
              ledger.uncertain = true;
              bumpLedger();
            }
            throw error;
          }
          if (ledger.deliveryEpoch !== startDeliveryEpoch) {
            ledger.uncertain = true;
            bumpLedger();
          }
        }
        return { entryKey, publish };
      } finally {
        ledger.inFlightCount = Math.max(0, ledger.inFlightCount - 1);
        bumpLedger();
      }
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

  const unsavedGuard = useWikiUnsavedGuard({
    dirty: dirty || isCurrentEntrySaving,
  });

  const startSave = (publish: boolean) => {
    const ledger = ensureLedger(activeEntryKey, body.blockId);
    if (ledger.inFlightCount > 0) return;
    if (
      body.blockId !== null &&
      ledger.persistedBlockId !== null &&
      body.blockId !== ledger.persistedBlockId
    ) {
      ledger.blockIdConflict = true;
    }
    const startDeliveryEpoch = ledger.deliveryEpoch;
    ledger.inFlightCount += 1;
    bumpLedger();
    const entryBlockId =
      syncedEntryKey === activeEntryKey
        ? ledger.persistedBlockId
        : body.blockId;
    save.mutate({
      targetWsId: wsId,
      entryKey: activeEntryKey,
      entryId: page.id,
      publish,
      snapshot: { title, slug, summary, markdown },
      shouldSave: dirty,
      blockId: entryBlockId ?? body.blockId,
      otherBlocks: body.otherBlocks,
      startDeliveryEpoch,
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && dirty && !isCurrentEntrySaving) startSave(false);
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
            disabled={!valid || !dirty || isCurrentEntrySaving}
            type="submit"
            variant="outline"
          >
            {t('save')}
          </Button>
          <Button
            disabled={!valid || isCurrentEntrySaving}
            onClick={() => startSave(true)}
            type="button"
          >
            {dirty ? t('save_and_publish') : t('publish')}
          </Button>
        </div>
      </div>
      {(!editsBody || body.otherBlocks > 0) && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          {editsBody
            ? t('structured_content', { count: body.otherBlocks })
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
      {editsBody && (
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
