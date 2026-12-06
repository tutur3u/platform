import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicDocsWikiReader } from '../../_components/public-wiki-reader';

// Keep docs.tuturuuu.com canonical during the pilot; flip indexing only at
// redirect cutover once public destinations are validated.
export const metadata: Metadata = { robots: { index: false, follow: false } };

interface Props {
  params: Promise<{ locale: string; path?: string[] }>;
}

export default function Page({ params }: Props) {
  return (
    <Suspense>
      <PublicDocsWikiReader params={params} />
    </Suspense>
  );
}
