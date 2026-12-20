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
import { type FormEvent, useState } from 'react';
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
  const [title, setTitle] = useState(page.title);
  const [slug, setSlug] = useState(page.slug);
  const [summary, setSummary] = useState(page.summary);
  const [markdown, setMarkdown] = useState(body.markdown);
  const [savedBaseline, setSavedBaseline] = useState<SitePageDraftSnapshot>({
    title: page.title,
    slug: page.slug,
    summary: page.summary,
    markdown: body.markdown,
  });
  const dirty =
    title !== savedBaseline.title ||
    slug !== savedBaseline.slug ||
    summary !== savedBaseline.summary ||
    markdown !== savedBaseline.markdown;
  const valid = Boolean(title.trim() && slug.trim());

  const save = useMutation({
    mutationFn: async ({
      publish,
      snapshot,
      shouldSave,
    }: {
      publish: boolean;
      snapshot: SitePageDraftSnapshot;
      shouldSave: boolean;
    }) => {
      if (shouldSave)
        await saveSitePage(
          wsId,
          page.id,
          {
            title: snapshot.title.trim(),
            slug: snapshot.slug.trim(),
            summary: snapshot.summary.trim(),
          },
          { ...body, markdown: snapshot.markdown }
        );
      if (publish) await publishSitePage(wsId, page.id, true);
      return { publish, snapshot, shouldSave };
    },
    onSuccess: ({ publish, snapshot, shouldSave }) => {
      if (shouldSave) {
        setSavedBaseline(snapshot);
      }
      toast.success(t(publish ? 'published' : 'saved'));
      router.refresh();
    },
    onError: () => toast.error(t('save_failed')),
  });

  const unsavedGuard = useWikiUnsavedGuard({
    dirty: dirty || save.isPending,
  });

  const startSave = (publish: boolean) => {
    save.mutate({
      publish,
      snapshot: { title, slug, summary, markdown },
      shouldSave: dirty,
    });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && dirty && !save.isPending) startSave(false);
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
            disabled={!valid || !dirty || save.isPending}
            type="submit"
            variant="outline"
          >
            {t('save')}
          </Button>
          <Button
            disabled={!valid || save.isPending}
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
