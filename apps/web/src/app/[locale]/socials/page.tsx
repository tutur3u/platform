import { ArrowUpRight, Mail } from '@tuturuuu/icons';
import {
  TUTURUUU_LOCAL_LOGO_URL,
  TuturuuLogo,
} from '@tuturuuu/ui/custom/tuturuuu-logo';
import {
  TUTURUUU_CEO_EMAIL,
  TUTURUUU_SOCIAL_LINKS,
  type TuturuuuSocialId,
} from '@tuturuuu/ui/custom/tuturuuu-socials';
import { cn } from '@tuturuuu/utils/format';
import { getTranslations } from 'next-intl/server';
import { GridSubstrate } from '@/components/landing/shared/atmosphere';
import { Link } from '@/i18n/routing';
import { CopyEmailButton } from './copy-email-button';

interface Props {
  params: Promise<{ locale: string }>;
}

/** Full static class strings, so Tailwind emits every network accent. */
const ACCENTS: Record<TuturuuuSocialId, string> = {
  facebook: 'bg-dynamic-blue/10 text-dynamic-blue',
  instagram: 'bg-dynamic-pink/10 text-dynamic-pink',
  linkedin: 'bg-dynamic-sky/10 text-dynamic-sky',
};

const LOCALES = [
  { locale: 'en', label: 'EN' },
  { locale: 'vi', label: 'VI' },
] as const;

const CEO_EMAIL_ID = 'socials-ceo-email';

const eyebrow =
  'px-1 font-mono-ui text-muted-foreground text-xs uppercase tracking-widest';

export default async function SocialsPage({ params }: Props) {
  const { locale: rawLocale } = await params;
  const locale = rawLocale === 'vi' ? 'vi' : 'en';
  const t = await getTranslations({ locale, namespace: 'socials' });

  return (
    <div className="relative isolate min-h-dvh overflow-x-clip bg-root-background text-foreground">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-40 -left-24 size-96 rounded-full bg-dynamic-blue/10 blur-3xl md:size-[36rem]" />
        <div className="absolute -top-32 -right-24 size-96 rounded-full bg-dynamic-orange/10 blur-3xl md:size-[36rem]" />
        <GridSubstrate size="48px" />
      </div>

      <header className="mx-auto flex max-w-6xl justify-end p-4 md:px-10 md:py-7">
        <nav
          aria-label={t('language')}
          className="inline-flex rounded-full border border-border bg-card p-1 font-mono-ui text-xs"
        >
          {LOCALES.map((option) => {
            const active = option.locale === locale;
            return (
              <Link
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'rounded-full px-3 py-1.5 transition-colors',
                  active
                    ? 'bg-foreground text-background'
                    : 'text-muted-foreground hover:text-foreground'
                )}
                href="/socials"
                hrefLang={option.locale}
                key={option.locale}
                locale={option.locale}
              >
                {option.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-md px-4 pt-2 pb-10 md:max-w-lg md:pt-12">
        <section className="flex flex-col items-center gap-4 pt-3 pb-7 text-center">
          <div className="grid size-20 place-items-center rounded-3xl border border-border bg-card shadow-elevation-1 md:size-22">
            <TuturuuLogo
              alt=""
              className="size-12 md:size-14"
              height={56}
              priority
              src={TUTURUUU_LOCAL_LOGO_URL}
              width={56}
            />
          </div>
          <h1 className="font-display font-bold text-3xl tracking-tight md:text-4xl">
            Tuturuuu
          </h1>
          <p className="max-w-[34ch] text-balance text-muted-foreground md:text-lg">
            {t('tagline')}
          </p>
        </section>

        <section aria-labelledby="socials-follow" className="space-y-3">
          <h2 className={eyebrow} id="socials-follow">
            {t('follow_us')}
          </h2>
          <ul className="grid gap-2.5">
            {TUTURUUU_SOCIAL_LINKS.map(
              ({ handle, href, icon: Icon, id, label }) => (
                <li key={id}>
                  <a
                    className="group flex items-center gap-3.5 rounded-2xl border border-border bg-card p-3 pr-4 shadow-elevation-1 outline-ring/50 transition-colors hover:border-foreground/25 focus-visible:outline-2"
                    href={href}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <span
                      className={cn(
                        'grid size-11 shrink-0 place-items-center rounded-xl',
                        ACCENTS[id]
                      )}
                    >
                      <Icon aria-hidden className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{label}</span>
                      <span className="block truncate font-mono-ui text-muted-foreground text-sm">
                        {handle}
                      </span>
                    </span>
                    <ArrowUpRight
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 motion-reduce:transition-none"
                    />
                  </a>
                </li>
              )
            )}
          </ul>
        </section>

        <section aria-labelledby="socials-ceo" className="mt-7 space-y-3">
          <h2 className={eyebrow} id="socials-ceo">
            {t('contact_ceo')}
          </h2>
          <div className="flex items-center gap-3.5 rounded-2xl border border-border bg-card p-3.5 shadow-elevation-1">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted">
              <Mail aria-hidden className="size-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <span className="block text-muted-foreground text-xs">
                {t('email')}
              </span>
              <a
                aria-label={`${t('send_email')}: ${TUTURUUU_CEO_EMAIL}`}
                className="block truncate font-medium font-mono-ui underline-offset-4 hover:underline"
                href={`mailto:${TUTURUUU_CEO_EMAIL}`}
                id={CEO_EMAIL_ID}
              >
                {TUTURUUU_CEO_EMAIL}
              </a>
            </div>
            <CopyEmailButton
              email={TUTURUUU_CEO_EMAIL}
              targetId={CEO_EMAIL_ID}
              labels={{
                copy: t('copy_email'),
                copied: t('copied'),
                selected: t('copy_selected'),
              }}
            />
          </div>
        </section>

        <footer className="mt-8 text-center">
          <Link
            aria-label={t('home')}
            className="font-mono-ui text-muted-foreground text-xs tracking-wider transition-colors hover:text-foreground"
            href="/"
          >
            tuturuuu.com
          </Link>
        </footer>
      </main>
    </div>
  );
}
