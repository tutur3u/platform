import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { redirect } from '@tuturuuu/start-bridge/next/navigation';

export const metadata: Metadata = { robots: NO_INDEX_ROBOTS };

export default async function PharmaciesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect(locale === 'vi' ? '/vi/products' : '/products');
}
