import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { AppLogo } from '../apps/app-logo';

export function LmsView() {
  const { t } = useI18n();
  return (
    <Page>
      <header className="flex max-w-2xl items-center gap-4">
        <AppLogo app="lms" className="size-12 shrink-0" />
        <div>
          <PageTitle>{t('lms.title')}</PageTitle>
          <p className="text-muted-foreground">{t('lms.audience')}</p>
        </div>
      </header>
      <p className="mt-6 max-w-2xl border-t pt-5 text-sm">
        {t('lms.availability')}
      </p>
    </Page>
  );
}
