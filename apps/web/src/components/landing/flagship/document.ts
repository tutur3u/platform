import en from '../../../../messages/en.json';
import vi from '../../../../messages/vi.json';
import { escapeCopy, type Copy, type Locale } from './copy';
import { personalDemos } from './demo-day';
import { teamDemos } from './demo-team';
import { worldDemos } from './demo-world';
import { page } from './page';

// Each language has a fixed document. Demo state lives in native browser controls.
function render(locale: Locale, messages: Copy) {
  const t = escapeCopy(messages);
  return page(t, locale, {
    ...personalDemos(t),
    ...teamDemos(t, locale),
    ...worldDemos(t),
  });
}

export const documents = {
  en: render('en', en.flagship),
  vi: render('vi', vi.flagship),
};
