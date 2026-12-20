'use client';

import { withAppBase } from '@tuturuuu/start-bridge/app-url';

import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { wikiPageHrefFactory } from '@tuturuuu/ui/wiki/wiki-markdown';
import { WikiMarkdownEditor } from '@tuturuuu/ui/wiki/wiki-markdown-editor';
import { WikiTemplatePicker } from '@tuturuuu/ui/wiki/wiki-template-picker';
import {
  guardWikiLinkClick,
  useWikiUnsavedGuard,
  WikiUnsavedChangesDialog,
} from '@tuturuuu/ui/wiki/wiki-unsaved-guard';
import {
  joinWikiPath,
  slugifyWikiSegment,
  type WikiTemplateId,
  wikiAssetPathPrefix,
  wikiTemplateBody,
} from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { Link, useRouter } from '@/i18n/routing';
import { wikiHref } from '../_lib/routes';
import { useWikiPageSave } from './use-wiki-page-save';
import { wikiClient } from './wiki-queries';
import { WikiSaveConflict } from './wiki-save-conflict';

export interface WikiEditorInitial {
  path: string;
  title: string;
  body: string;
  revision: number;
}

export function WikiPageEditor({
  wsId,
  ws,
  spaceSlug,
  initial,
  parentPath = '',
  existingPaths,
}: {
  wsId: string;
  ws: string;
  spaceSlug: string;
  /** Null when creating a page. */
  initial: WikiEditorInitial | null;
  parentPath?: string;
  existingPaths: string[];
}) {
  const t = useTranslations('wiki.page_editor');
  const router = useRouter();
  const href = wikiHref(ws);
  const contentBase = withAppBase(href.base);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [message, setMessage] = useState('');
  const [template, setTemplate] = useState<WikiTemplateId>('blank');
  const [baseRevision, setBaseRevision] = useState(initial?.revision);
  const path =
    initial?.path ?? joinWikiPath(parentPath, slugifyWikiSegment(title));
  const taken = !initial && existingPaths.includes(path);
  const dirty = initial
    ? title !== initial.title || body !== initial.body
    : Boolean(title.trim() || body.trim());
  const { state, save, reset } = useWikiPageSave({
    wsId,
    spaceSlug,
    onSaved: (result) => {
      router.push(href.page(spaceSlug, result.path));
      router.refresh();
    },
  });

  const cancelHref = initial
    ? href.page(spaceSlug, initial.path)
    : href.space(spaceSlug);
  const guard = useWikiUnsavedGuard({ dirty, disabled: save.isSuccess });

  const submit = (event?: FormEvent, revision = baseRevision) => {
    event?.preventDefault();
    if (!title.trim() || taken || save.isPending) return;
    save.mutate(
      {
        path,
        title: title.trim(),
        body,
        message,
        ...(revision !== undefined && { baseRevision: revision }),
        createParents: !initial,
      },
      { onError: () => toast.error(t('save_failed')) }
    );
  };

  const assetPrefix = wikiAssetPathPrefix(wsId, spaceSlug);
  const uploadImage = async (file: File) => {
    const { url } = await wikiClient(wsId).uploadAsset(spaceSlug, file);
    return { url };
  };

  const searchPages = async (query: string) => {
    const q = query.trim();
    if (!q) return [];
    const { hits } = await wikiClient(wsId).search({ q, limit: 10 });
    return hits.map((hit) => ({
      path: hit.path,
      title: hit.title,
      ...(hit.space_slug !== spaceSlug && { space: hit.space_slug }),
    }));
  };

  return (
    <form
      className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6 md:px-8"
      onSubmit={submit}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="font-semibold text-xl tracking-tight">
            {initial ? t('edit_title') : t('new_title')}
          </h1>
          {dirty && <Badge variant="warning">{t('unsaved')}</Badge>}
        </div>
        <div className="flex gap-2">
          <Button asChild variant="ghost">
            <Link
              href={cancelHref}
              onClick={(event) =>
                guardWikiLinkClick(event, () => router.push(cancelHref))
              }
            >
              {t('cancel')}
            </Link>
          </Button>
          <Button
            disabled={!title.trim() || taken || save.isPending}
            type="submit"
          >
            {t('save')}
          </Button>
        </div>
      </div>
      {state.kind === 'conflict' && (
        <WikiSaveConflict
          busy={save.isPending}
          latest={state.latest}
          mine={body}
          onDiscard={() => {
            reset();
            router.push(href.page(spaceSlug, path));
            router.refresh();
          }}
          onKeepMine={() => {
            setBaseRevision(state.latest.revision);
            submit(undefined, state.latest.revision);
          }}
        />
      )}
      {state.kind === 'parent_missing' && (
        <p className="text-destructive text-sm" role="alert">
          {t('parent_missing')}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-2">
          <Label htmlFor="wiki-page-title">{t('title_label')}</Label>
          <Input
            id="wiki-page-title"
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('title_placeholder')}
            required
            value={title}
          />
          {!initial && (
            <p
              className="break-all text-muted-foreground text-xs"
              role={taken ? 'alert' : undefined}
            >
              {taken ? t('path_taken', { path }) : t('path_preview', { path })}
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="wiki-page-message">{t('message_label')}</Label>
          <Input
            id="wiki-page-message"
            maxLength={500}
            onChange={(event) => setMessage(event.target.value)}
            placeholder={t('message_placeholder')}
            value={message}
          />
        </div>
      </div>
      {!initial && (
        <WikiTemplatePicker
          onSelect={(id, templateBody) => {
            setTemplate(id);
            if (!body.trim() || body === wikiTemplateBody(template))
              setBody(templateBody);
          }}
          value={template}
        />
      )}
      <WikiMarkdownEditor
        hrefForPage={wikiPageHrefFactory(contentBase, spaceSlug)}
        internalPrefixes={[
          `${contentBase}/`,
          `${href.base}/wiki/`,
          `${assetPrefix}/`,
        ]}
        onChange={setBody}
        onUploadImage={uploadImage}
        searchPages={searchPages}
        spaceSlug={spaceSlug}
        value={body}
      />
      <WikiUnsavedChangesDialog
        cancelLabel={t('keep_editing')}
        description={t('discard_description')}
        discardLabel={t('discard_confirm')}
        onCancel={guard.cancel}
        onDiscard={guard.discard}
        open={guard.open}
        title={t('discard_title')}
      />
    </form>
  );
}
