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
  const [title, setTitle] = useState(page.title);
  const [slug, setSlug] = useState(page.slug);
  const [summary, setSummary] = useState(page.summary);
  const [markdown, setMarkdown] = useState(body.markdown);
  const [syncedEntryId, setSyncedEntryId] = useState(page.id);
  const [lastPropsSnapshot, setLastPropsSnapshot] = useState(initialSnapshot);
  const [savedBaseline, setSavedBaseline] = useState(initialSnapshot);
  const [persistedBlockId, setPersistedBlockId] = useState<string | null>(
    body.blockId
  );
  const [saveUncertain, setSaveUncertain] = useState(false);
  const activeEntryIdRef = useRef(page.id);
  const sessionRef = useRef(0);
  if (activeEntryIdRef.current !== page.id) {
    activeEntryIdRef.current = page.id;
    sessionRef.current += 1;
  }
  const hasLocalSaveRef = useRef(false);
  const isCurrentSession = (entryId: string, session: number) =>
    activeEntryIdRef.current === entryId && sessionRef.current === session;

  useEffect(() => {
    const incoming: SitePageDraftSnapshot = {
      title: page.title,
      slug: page.slug,
      summary: page.summary,
      markdown: body.markdown,
    };
    if (syncedEntryId !== page.id) {
      hasLocalSaveRef.current = false;
      setSyncedEntryId(page.id);
      setLastPropsSnapshot(incoming);
      setSavedBaseline(incoming);
      setPersistedBlockId(body.blockId);
      setSaveUncertain(false);
      setTitle(incoming.title);
      setSlug(incoming.slug);
      setSummary(incoming.summary);
      setMarkdown(incoming.markdown);
      return;
    }
    if (body.blockId) {
      setPersistedBlockId((current) => current ?? body.blockId);
    }
    if (
      !hasLocalSaveRef.current &&
      !saveUncertain &&
      !snapshotsEqual(lastPropsSnapshot, incoming)
    ) {
      setLastPropsSnapshot(incoming);
      setSavedBaseline(incoming);
    }
  }, [
    body.blockId,
    body.markdown,
    lastPropsSnapshot,
    page.id,
    page.slug,
    page.summary,
    page.title,
    saveUncertain,
    syncedEntryId,
  ]);

  const fieldsDirty =
    title !== savedBaseline.title ||
    slug !== savedBaseline.slug ||
    summary !== savedBaseline.summary ||
    markdown !== savedBaseline.markdown;
  const dirty = fieldsDirty || saveUncertain;
  const valid = Boolean(title.trim() && slug.trim());

  const save = useMutation({
    mutationFn: async ({
      entryId,
      session,
      publish,
      snapshot,
      shouldSave,
      blockId,
    }: {
      entryId: string;
      session: number;
      publish: boolean;
      snapshot: SitePageDraftSnapshot;
      shouldSave: boolean;
      blockId: string | null;
    }) => {
      if (shouldSave) {
        if (isCurrentSession(entryId, session)) {
          hasLocalSaveRef.current = true;
        }
        let saved: { blockId: string | null } | undefined;
        try {
          saved = await saveSitePage(
            wsId,
            entryId,
            {
              title: snapshot.title.trim(),
              slug: snapshot.slug.trim(),
              summary: snapshot.summary.trim(),
            },
            { ...body, blockId, markdown: snapshot.markdown }
          );
        } catch (error) {
          if (isCurrentSession(entryId, session)) {
            setSaveUncertain(true);
          }
          throw error;
        }
        if (isCurrentSession(entryId, session)) {
          if (saved?.blockId) {
            setPersistedBlockId(saved.blockId);
          }
          setSavedBaseline(snapshot);
          setSaveUncertain(false);
        }
      }
      if (publish) await publishSitePage(wsId, entryId, true);
      return { entryId, publish, session };
    },
    onSuccess: ({ entryId, publish, session }) => {
      if (!isCurrentSession(entryId, session)) return;
      toast.success(t(publish ? 'published' : 'saved'));
      router.refresh();
    },
    onError: (_error, { entryId, session }) => {
      if (!isCurrentSession(entryId, session)) return;
      toast.error(t('save_failed'));
    },
  });

  const isCurrentEntrySaving =
    save.isPending &&
    save.variables?.entryId === page.id &&
    save.variables?.session === sessionRef.current;

  const unsavedGuard = useWikiUnsavedGuard({
    dirty: dirty || isCurrentEntrySaving,
  });

  const startSave = (publish: boolean) => {
    const activeBlockId =
      syncedEntryId === page.id ? persistedBlockId : body.blockId;
    save.mutate({
      entryId: page.id,
      session: sessionRef.current,
      publish,
      snapshot: { title, slug, summary, markdown },
      shouldSave: dirty,
      blockId: activeBlockId ?? body.blockId,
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
