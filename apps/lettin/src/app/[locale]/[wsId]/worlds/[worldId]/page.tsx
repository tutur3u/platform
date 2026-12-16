import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { z } from 'zod';
import { WorldStudio } from '@/components/world-studio';
import Loading from '../loading';

type PageProps = {
  searchParams: Promise<{ entry?: string }>;
  params: Promise<{ wsId: string; worldId: string }>;
};

export default async function Page({ params, searchParams }: PageProps) {
  await connection();
  const route = await params;
  if (!z.guid().safeParse(route.worldId).success) notFound();
  return (
    <Suspense fallback={<Loading />}>
      <WorldStudio {...route} initialEntry={(await searchParams).entry} />
    </Suspense>
  );
}
