import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';
import { PrepRuntime, PrepSkeleton } from '../prep-runtime';

interface Props {
  params: Promise<{ locale: string; path?: string[] }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('workshop-prep');
  return {
    title: t('meta_title'),
    description: t('meta_description'),
    robots: NO_INDEX_ROBOTS,
  };
}

/**
 * EduFest 2026 workshop preparation. Login required; content comes from the
 * root workspace Wiki space "edufest-2026-workshop" and is rendered only for
 * viewers that space admits (see apps/web/src/lib/workshops/edufest-prep.ts).
 */
export default function EdufestPrepPage({ params }: Props) {
  return (
    <Suspense fallback={<PrepSkeleton />}>
      <PrepRuntime params={params} />
    </Suspense>
  );
}
