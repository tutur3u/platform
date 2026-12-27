import { enPopulate, type PopulateKey } from '../../i18n/en-populate';
import { viPopulate } from '../../i18n/vi-populate';
import { useI18n } from '../../i18n';

/**
 * Smart Populate strings, read from their own bundles so the feature does not depend on
 * the order the app bundles are registered in. The same keys are also merged into the
 * app bundles for search and tooling.
 */
export function usePopulateText() {
  const { language } = useI18n();
  const messages: Record<PopulateKey, string> = language === 'vi' ? viPopulate : enPopulate;
  const p = (key: PopulateKey, values: Record<string, string | number> = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
  const industry = (id: string) => {
    if (id.startsWith('custom:')) return id.slice('custom:'.length);
    const key = `populate.industry.${id}`;
    return key in messages ? messages[key as PopulateKey] : id;
  };
  return { p, industry, language };
}
