import type { ReactNode } from 'react';
import { createLocalizedMarketingMetadata } from '@/lib/seo/marketing-metadata';

export const generateMetadata = createLocalizedMarketingMetadata({
  namespace: 'marketingSeo.legal_children_notice',
  pathname: '/legal/children',
});

export default function ChildrenNoticeLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
