import { FIRECRAWL_TERMS } from '../../web/types';
import { useI18n } from '../i18n';

/** Stands before every way to turn the web on. */
export function FirecrawlTerms({ className }: { className?: string }) {
  const { t } = useI18n();
  return <p className={className} data-web-terms>{t('web.terms')} <a className="underline underline-offset-2" href={FIRECRAWL_TERMS} target="_blank" rel="noopener noreferrer">{t('web.termsLink')}</a></p>;
}
