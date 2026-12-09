import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { loadShortenerManagerPage } from '@/lib/shortener-manager/load-page';
import { ShortenerManager } from './shortener-manager';

export const metadata: Metadata = {
  title: 'Shortener',
  robots: NO_INDEX_ROBOTS,
};

/**
 * Staff manager for platform `ttr.gg` links. The database manager check
 * decides access on the server; anyone it refuses gets the not-found page.
 */
export default async function ShortenerManagerPage() {
  await connection();
  const result = await loadShortenerManagerPage();
  if (result.kind === 'refused') notFound();
  return <ShortenerManager initialPage={result.page} />;
}
