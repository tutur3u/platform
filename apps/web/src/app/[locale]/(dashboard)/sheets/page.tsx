import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from 'next';
import { OfficeAppEntry } from '../_components/office-app-entry';

export const metadata: Metadata = {
  title: 'Sheets',
  robots: NO_INDEX_ROBOTS,
};

export default function OfficePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  return <OfficeAppEntry app="sheets" params={params} />;
}
