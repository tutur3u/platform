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
  unacknowledgedLocalSave: boolean;
  pendingRefreshCount: number;
  lastCommittedSnapshot: SitePageDraftSnapshot | null;
  persistedBlockId: string | null;
}

function getEntryKey(wsId: string, entryId: string) {
  return `${wsId}:${entryId}`;
}

function isOlderTimestamp(candidate: string, baseline: string): boolean {
  const candidateMs = Date.parse(candidate);
  const baselineMs = Date.parse(baseline);
  if (!Number.isNaN(candidateMs) && !Number.isNaN(baselineMs)) {
    return candidateMs < baselineMs;
  }
  return false;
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
  const [ledgerVersion, setLedgerVersion] = useState(0);
  const ledgerRef = useRef<Map<string, EntryWriteLedger>>(new Map());
  const activeEntryKeyRef = useRef(activeEntryKey);
  activeEntryKeyRef.current = activeEntryKey;
  const lastReconciledPageRef = useRef(page);
  const lastReconciledBodyRef = useRef(body);
  const lastReconciledSnapshotRef = useRef(initialSnapshot);
  const lastReconciledUpdatedAtRef = useRef(page.updatedAt);
  const maxSeenUpdatedAtRef = useRef(page.updatedAt);

  const bumpLedger = () => setLedgerVersion((version) => version + 1);

  const ensureLedger = (key: string, initialBlockId: string | null) => {
    let ledger = ledgerRef.current.get(key);
    if (!ledger) {
      ledger = {
        inFlightCount: 0,
        uncertain: false,
        unacknowledgedLocalSave: false,
        pendingRefreshCount: 0,
        lastCommittedSnapshot: null,
        persistedBlockId: initialBlockId,
      };
      ledgerRef.current.set(key, ledger);
    } else if (initialBlockId && !ledger.persistedBlockId) {
      ledger.persistedBlockId = initialBlockId;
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
    const ledger = ledgerRef.current.get(activeEntryKey);
    if (syncedEntryKey !== activeEntryKey) {
      let nextBaseline = incoming;
      if (ledger) {
        if (body.blockId && !ledger.persistedBlockId) {
          ledger.persistedBlockId = body.blockId;
        }
        if (ledger.lastCommittedSnapshot) {
          if (snapshotsEqual(incoming, ledger.lastCommittedSnapshot)) {
            if (ledger.inFlightCount === 0) {
              ledger.unacknowledgedLocalSave = false;
              ledger.pendingRefreshCount = Math.max(
                0,
                ledger.pendingRefreshCount - 1
              );
            }
          } else if (
            ledger.inFlightCount > 0 ||
            ledger.unacknowledgedLocalSave ||
            ledger.pendingRefreshCount > 0
          ) {
            nextBaseline = ledger.lastCommittedSnapshot;
          }
        }
      }
      lastReconciledPageRef.current = page;
      lastReconciledBodyRef.current = body;
      lastReconciledSnapshotRef.current = incoming;
      lastReconciledUpdatedAtRef.current = page.updatedAt;
      maxSeenUpdatedAtRef.current = page.updatedAt;
      setSyncedEntryKey(activeEntryKey);
      setSavedBaseline(nextBaseline);
      setTitle(incoming.title);
      setSlug(incoming.slug);
      setSummary(incoming.summary);
      setMarkdown(incoming.markdown);
      return;
    }
    if (body.blockId && ledger && !ledger.persistedBlockId) {
      ledger.persistedBlockId = body.blockId;
    }
    const propsDelivered =
      page !== lastReconciledPageRef.current ||
      body !== lastReconciledBodyRef.current ||
      page.updatedAt !== lastReconciledUpdatedAtRef.current ||
      !snapshotsEqual(lastReconciledSnapshotRef.current, incoming);
    if (!propsDelivered) {
      return;
    }
    if (ledger && ledger.inFlightCount > 0) {
      return;
    }
    lastReconciledPageRef.current = page;
    lastReconciledBodyRef.current = body;
    lastReconciledSnapshotRef.current = incoming;
    lastReconciledUpdatedAtRef.current = page.updatedAt;
    if (isOlderTimestamp(page.updatedAt, maxSeenUpdatedAtRef.current)) {
      if (ledger && ledger.pendingRefreshCount > 0) {
        ledger.pendingRefreshCount -= 1;
      }
      return;
    }
    if (isOlderTimestamp(maxSeenUpdatedAtRef.current, page.updatedAt)) {
      maxSeenUpdatedAtRef.current = page.updatedAt;
    }
    if (ledger && ledger.uncertain) {
      return;
    }
    if (snapshotsEqual(incoming, savedBaseline)) {
      if (ledger) {
        ledger.unacknowledgedLocalSave = false;
        if (ledger.pendingRefreshCount > 0) {
          ledger.pendingRefreshCount -= 1;
        }
      }
      return;
    }
    if (
      !ledger ||
      (!ledger.unacknowledgedLocalSave && ledger.pendingRefreshCount === 0)
    ) {
      setSavedBaseline(incoming);
      return;
    }
    ledger.uncertain = true;
    bumpLedger();
  }, [
    activeEntryKey,
    body,
    ledgerVersion,
    page,
    savedBaseline,
    syncedEntryKey,
  ]);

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
    }: {
      targetWsId: string;
      entryKey: string;
      entryId: string;
      publish: boolean;
      snapshot: SitePageDraftSnapshot;
      shouldSave: boolean;
      blockId: string | null;
      otherBlocks: number;
    }) => {
      const ledger = ensureLedger(entryKey, blockId);
      try {
        if (shouldSave) {
          let saved: { blockId: string | null } | undefined;
          try {
            saved = await saveSitePage(
              targetWsId,
              entryId,
              {
                title: snapshot.title.trim(),
                slug: snapshot.slug.trim(),
                summary: snapshot.summary.trim(),
              },
              { blockId, markdown: snapshot.markdown, otherBlocks }
            );
          } catch (error) {
            ledger.uncertain = true;
            bumpLedger();
            throw error;
          }
          if (saved?.blockId) {
            ledger.persistedBlockId = saved.blockId;
          }
          ledger.lastCommittedSnapshot = snapshot;
          ledger.unacknowledgedLocalSave = true;
          ledger.uncertain = false;
          if (activeEntryKeyRef.current === entryKey) {
            setSavedBaseline(snapshot);
          }
          bumpLedger();
        }
        if (publish) await publishSitePage(targetWsId, entryId, true);
        return { didSave: shouldSave, entryKey, publish };
      } finally {
        ledger.inFlightCount = Math.max(0, ledger.inFlightCount - 1);
        bumpLedger();
      }
    },
    onSuccess: ({ didSave, entryKey, publish }) => {
      if (activeEntryKeyRef.current !== entryKey) return;
      if (didSave) {
        const ledger = ledgerRef.current.get(entryKey);
        if (ledger) {
          ledger.pendingRefreshCount += 1;
        }
      }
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
