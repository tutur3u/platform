import { getConsentDocument } from '@tuturuuu/legal';
import { toLegalPageConfig } from '@/components/legal/canonical-legal-config';
import { LegalPageLayout } from '@/components/legal/legal-page-layout';

export default async function PersonalDataConsentPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <LegalPageLayout
      config={toLegalPageConfig(
        getConsentDocument('personal-data-consent', locale)
      )}
    />
  );
}
