import type { ReactNode } from 'react';
import { createLocalizedMarketingMetadata } from '@/lib/seo/marketing-metadata';

export const generateMetadata = createLocalizedMarketingMetadata({
  namespace: 'marketingSeo.legal_ai_notice',
  pathname: '/legal/ai-notice',
});

export default function AiNoticeLayout({ children }: { children: ReactNode }) {
  return children;
}
