import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { bootScript } from '../boot';
import type { Lang } from '../components/shared';

/** The staff page's head: a title, kept out of search and link previews. */
export function dayPlanHead(lang: Lang) {
  const t = lang === 'en' ? en : vi;
  return {
    meta: [
      { title: `${t.dayPlan.title} · Tuturuuu` },
      { name: 'robots', content: 'noindex, nofollow' },
    ],
    scripts: [bootScript()],
  };
}
