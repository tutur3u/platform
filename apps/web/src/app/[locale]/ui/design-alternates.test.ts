import { expect, it, vi } from 'vitest';
import {
  generateMetadata,
  generateStaticParams,
} from '../(marketing)/design/[[...slug]]/page';

vi.mock('server-only', () => ({}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

it.each(generateStaticParams().map(({ slug }) => ['', ...slug].join('/')))(
  'links both languages of /design%s',
  async (path) => {
    const page = (locale: string) =>
      expect.stringMatching(
        new RegExp(`^https?://[^/]+/${locale}/design${path}$`, 'u')
      );
    const slug = path.split('/').slice(1);

    for (const locale of ['en', 'vi']) {
      const { alternates } = await generateMetadata({
        params: Promise.resolve({ locale, slug }),
      });

      expect(alternates).toEqual({
        canonical: page(locale),
        languages: { en: page('en'), vi: page('vi'), 'x-default': page('en') },
      });
    }
  }
);
