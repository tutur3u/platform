import type { ReactNode } from 'react';
import { createLocalizedMarketingMetadata } from '@/lib/seo/marketing-metadata';

export const generateMetadata = createLocalizedMarketingMetadata({
  namespace: 'marketingSeo.legal_personal_data_consent',
  pathname: '/legal/personal-data-consent',
});

export default function PersonalDataConsentLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
