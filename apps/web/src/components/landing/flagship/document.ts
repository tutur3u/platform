import en from '../../../../messages/en.json';
import vi from '../../../../messages/vi.json';
import { escapeCopy, type Locale } from './copy';
import { personalDemos } from './demo-day';
import { teamDemos } from './demo-team';
import { worldDemos } from './demo-world';
import { page } from './page';

// Each language has a fixed document. Demo state lives in native browser controls.
export function render(locale: Locale, plans: boolean) {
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
 * Shows the plans on the page. While off, the page leaves them out and its
 * Pricing links open /pricing. Turn it on once prices and limits are final.
 */
export const SHOW_PLANS = false;

export const documents = {
  en: render('en', SHOW_PLANS),
  vi: render('vi', SHOW_PLANS),
};
