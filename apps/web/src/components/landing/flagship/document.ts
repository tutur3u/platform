import {
  createHomepageStructuredData,
  serializeStructuredData,
} from '@/lib/seo/structured-data';
import en from '../../../../messages/en.json';
import vi from '../../../../messages/vi.json';
import { escapeCopy, type Locale } from './copy';
import { personalDemos } from './demo-day';
import { teamDemos } from './demo-team';
import { worldDemos } from './demo-world';
import { documentHead } from './head';
import { page, type Plans } from './page';
import type { StateOf } from './pricing';

// Each language has a fixed document. Demo state lives in native browser controls.
export function render(
  locale: Locale,
  plans: Plans = 'shown',
  stateOf?: StateOf
) {
  const messages = locale === 'en' ? en : vi;
  const t = escapeCopy(messages.flagship);
  const { title, description } = messages.marketingSeo.home;
  const data = createHomepageStructuredData({ locale, title, description });
  const head = `${documentHead({ locale, pathname: '/', title, description })}
<script type="application/ld+json">${serializeStructuredData(data)}</script>`;
  return page(
    t,
    locale,
    {
      ...personalDemos(t),
      ...teamDemos(t, locale),
      ...worldDemos(t),
    },
    plans,
    head,
    stateOf
  );
}

export const documents = {
  en: render('en'),
  vi: render('vi'),
};
