'use client';

import { X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { appLink, arrived, preference } from './open-in-app/state';

/** Once for each time a document is loaded, whatever is mounted again. */
let handedOver = false;

/** A small offer to open the page in the desktop app. The page stays usable. */
export function OpenInApp() {
  const t = useTranslations('desktop_link');
  const pathname = usePathname();
  const [link, setLink] = useState<string | null>(null);
  const [always, setAlways] = useState(false);

  // The address bar holds the path that people see, which the router's may not.
  useEffect(() => {
    const { location, navigator } = window;
    const offered = preference.offered(location.search);
    const next =
      offered && !preference.closed()
        ? appLink(location, navigator, 'tuturuuuDesktop' in window)
        : null;
    setLink(next);
    setAlways(preference.always());
    if (handedOver) return;
    handedOver = true;
    const [entry] = performance.getEntriesByType('navigation') as {
      type?: string;
    }[];
    if (
      next &&
      preference.always() &&
      arrived(entry?.type, document.referrer, location.search)
    )
      location.assign(next);
  }, [pathname]);

  if (!link) return null;
  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-3 rounded-lg border bg-popover p-2 text-popover-foreground shadow-md print:hidden">
      <Button asChild size="sm">
        <a href={link}>{t('open')}</a>
      </Button>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={always}
          onCheckedChange={(checked) => {
            preference.setAlways(checked === true);
            setAlways(checked === true);
          }}
        />
        {t('always')}
      </label>
      <Button
        aria-label={t('close')}
        size="icon"
        variant="ghost"
        className="size-8"
        onClick={() => {
          preference.close();
          setLink(null);
        }}
      >
        <X className="size-4" />
      </Button>
    </div>
  );
}
