import { Download } from '@tuturuuu/icons/lucide-static';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { getTranslations } from 'next-intl/server';
import { LumenMark } from './lumen-mark';

// A fixed release that always names the newest Lumen, apart from the other
// products released in this repository.
const RELEASES_URL =
  'https://github.com/tutur3u/platform/releases/tag/lumen-latest';
export const LUMEN_MAC_URL =
  'https://github.com/tutur3u/platform/releases/download/lumen-latest/Lumen-macos-arm64.dmg';

export async function LumenInstall() {
  const t = await getTranslations('desktop_download');

  return (
    <section
      id="lumen"
      aria-labelledby="lumen-title"
      className="mt-12 scroll-mt-24"
    >
      <Card className="grid gap-0 overflow-hidden p-0 md:grid-cols-[1fr_14rem]">
        <div className="min-w-0 p-6">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="lumen-title"
              className="font-display font-semibold text-3xl tracking-tight"
            >
              Lumen
            </h2>
            <Badge variant="outline">{t('lumen.preview')}</Badge>
          </div>
          <p className="mt-2 max-w-md text-pretty text-muted-foreground">
            {t('lumen.description')}
          </p>
          <Button asChild size="lg" className="mt-6 w-full sm:w-auto">
            <a href={LUMEN_MAC_URL}>
              <Download aria-hidden="true" />
              {t('lumen.download_mac')}
            </a>
          </Button>
          <p className="mt-3 text-muted-foreground text-sm">
            {t('lumen.mac_note')} {t('lumen.others')}
          </p>
          <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {[
              { href: RELEASES_URL, label: t('lumen.releases') },
              {
                href: 'https://github.com/tutur3u/platform/tree/main/apps/lumen/app',
                label: t('lumen.source'),
              },
            ].map(({ href, label }) => (
              <a
                key={href}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
              >
                {label}
                <span className="sr-only"> {t('opens_new_tab')}</span>
              </a>
            ))}
          </p>
        </div>
        <div className="order-first flex min-h-36 items-center justify-center border-border/70 border-b bg-background md:order-none md:border-b-0 md:border-l">
          <LumenMark className="size-20 md:size-24" />
        </div>
      </Card>
    </section>
  );
}
