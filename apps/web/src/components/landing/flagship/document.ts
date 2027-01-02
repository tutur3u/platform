import en from '../../../../messages/en.json';
import vi from '../../../../messages/vi.json';
import { escapeCopy, type Locale } from './copy';
import { personalDemos } from './demo-day';
import { teamDemos } from './demo-team';
import { worldDemos } from './demo-world';
import { page, type Plans } from './page';

// Each language has a fixed document. Demo state lives in native browser controls.
export function render(locale: Locale, plans: Plans) {
  const t = escapeCopy((locale === 'en' ? en : vi).flagship);
  return page(
    t,
    locale,
    {
      ...personalDemos(t),
      ...teamDemos(t, locale),
      ...worldDemos(t),
    },
    plans
  );
}

/**
 * How the page shows the plans.
 * - `hidden`: not at all. Its Pricing links open /pricing.
 * - `upcoming`: today's prices lead on the plans on sale, new ones are marked.
 * - `live`: the new prices are in force. Use it only after the public catalog
 *   and its checkout offers are verified.
 */
export const PLANS: Plans = 'hidden';

export const documents = {
  en: render('en', PLANS),
  vi: render('vi', PLANS),
};
