import type { Metadata } from '@tuturuuu/start-bridge/next';
import { notFound } from '@tuturuuu/start-bridge/next/navigation';
import { connection } from '@tuturuuu/start-bridge/next/server';
import {
  buildSiteOverview,
  siteBodyEditable,
  siteEditorUrl,
  sitePageBody,
  sitePageImages,
  toSitePage,
} from '@/lib/site/site-model';
import { SitePageEditor } from '../_components/site-page-editor';
import { loadWikiSite } from '../_lib/site-context';

export const metadata: Metadata = {
  title: 'Edit website page',
  description: 'Edit a page of your workspace website.',
};

export default async function WikiSiteEntryPage({
  params,
}: {
  params: Promise<{ wsId: string; entryId: string }>;
}) {
  await connection();
  const { wsId: ws, entryId } = await params;
  const { wsId, studio } = await loadWikiSite(ws);
  const entry = studio.entries.find((item) => item.id === entryId);
  if (!entry) notFound();
  const page = toSitePage(entry);
  const section = buildSiteOverview(studio).sections.find(
    (item) => item.id === page.sectionId
  );
  if (!section) notFound();
  const body = sitePageBody(studio.blocks, entry.id);
  const collection = studio.collections.find((item) => item.id === section.id);
  return (
    <SitePageEditor
      body={body}
      editsBody={siteBodyEditable(studio, section.id, body)}
      collectionType={collection?.collection_type ?? section.type}
      images={sitePageImages(studio, entry.id)}
      page={page}
      section={{ id: section.id, title: section.title }}
      siteEditorHref={siteEditorUrl(
        studio.binding.canonical_project?.metadata,
        page,
        collection?.slug ?? section.slug
      )}
      ws={ws}
      wsId={wsId}
    />
  );
}
