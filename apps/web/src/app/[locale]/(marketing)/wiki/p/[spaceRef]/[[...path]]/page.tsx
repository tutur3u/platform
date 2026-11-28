import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicWikiReader } from '../../../_components/public-wiki-reader';

export const metadata: Metadata = { robots: { index: false, follow: false } };

interface Props {
  params: Promise<{ locale: string; spaceRef: string; path?: string[] }>;
}

export default function Page({ params }: Props) {
  return (
    <Suspense>
      <PublicWikiReader params={params} />
    </Suspense>
  );
}
