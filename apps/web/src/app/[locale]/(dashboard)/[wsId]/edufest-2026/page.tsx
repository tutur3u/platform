import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import {
  parseReadinessFilter,
  ReadinessBoard,
} from '@/components/edufest-2026/readiness-board';
import { EDUFEST_READINESS } from '@/lib/edufest-2026/readiness-data';
import { resolveEdufestStaffAccess } from '@/lib/edufest-2026/staff-access';

export const metadata: Metadata = {
  title: 'EduFest 2026 readiness',
  robots: { index: false, follow: false },
};

interface Props {
  params: Promise<{ locale: string; wsId: string }>;
  searchParams: Promise<{ status?: string }>;
}

/**
 * Staff-only EduFest 2026 demo readiness. The access check runs on the
 * server before any readiness data is rendered; everyone else, signed out
 * included, gets notFound() so the route does not reveal itself.
 */
export default async function EdufestReadinessPage({
  params,
  searchParams,
}: Props) {
  await connection();
  const { locale, wsId } = await params;
  const access = await resolveEdufestStaffAccess(wsId);
  if (!access.ok) notFound();

  const { status } = await searchParams;
  return (
    <ReadinessBoard
      items={EDUFEST_READINESS}
      now={Date.now()}
      locale={locale === 'vi' ? 'vi' : 'en'}
      filter={parseReadinessFilter(status)}
      basePath={`/${wsId}/edufest-2026`}
    />
  );
}
