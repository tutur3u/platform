import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getPageAlternates } from '@/lib/seo/marketing-metadata';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return { alternates: getPageAlternates('/account/delete', locale) };
}

export default function AccountDeleteLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
