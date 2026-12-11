import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicDocsWikiReader } from '../../_components/public-wiki-reader';

export const metadata: Metadata = { robots: { index: false, follow: false } };

interface Props {
  params: Promise<{ locale: string; path?: string[] }>;
}

export default function Page({ params }: Props) {
  return (
    <Suspense>
      <PublicDocsWikiReader handle="lumen" params={params} />
    </Suspense>
  );
}
