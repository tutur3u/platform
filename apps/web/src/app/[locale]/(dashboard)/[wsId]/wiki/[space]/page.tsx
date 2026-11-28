import { wikiSourceSpaceSlugSchema } from '@tuturuuu/wiki-core/source';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { WikiSpaceHome } from '../_components/wiki-space-home';
import { WikiSpaceShell } from '../_components/wiki-space-shell';
import { loadWikiSpace } from '../_lib/context';

export const metadata: Metadata = {
  title: 'Wiki space',
  description: 'Pages of a wiki space in your Tuturuuu workspace.',
};

export default async function WikiSpacePage({
  params,
}: {
  params: Promise<{ wsId: string; space: string }>;
}) {
  await connection();
  const { wsId: ws, space } = await params;
  if (!wikiSourceSpaceSlugSchema.safeParse(space).success) notFound();
  // Share-token reading is not served on signed-in dashboard pages.
  const ctx = await loadWikiSpace(ws, space, null);
  return (
    <WikiSpaceShell ctx={ctx} ws={ws}>
      <WikiSpaceHome ctx={ctx} ws={ws} />
    </WikiSpaceShell>
  );
}
