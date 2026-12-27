import { ArrowUpRight, ChevronLeft } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { Page, PageTitle, PAGE_X } from '../../components/page';
import { useI18n } from '../../i18n';
import { AppLogo } from '../apps/app-logo';
import { ShowcaseView } from './showcase';

/** The website's Worlds. A click on it asks first and then opens the person's browser. */
const WEBSITE = 'https://tuturuuu.com/worlds';

/** Worlds on this Mac: the EduFest hall is the first world to open here. */
export function WorldsHome() {
  const { t } = useI18n();
  const [isInHall, setIsInHall] = useState(false);

  if (isInHall)
    return (
      <>
        <div className={`pt-4 ${PAGE_X}`}>
          <Button variant="ghost" size="sm" onClick={() => setIsInHall(false)}>
            <ChevronLeft aria-hidden="true" />
            {t('showcase.back')}
          </Button>
        </div>
        <ShowcaseView />
      </>
    );
  return (
    <Page className="space-y-6 pb-16">
      <PageTitle>{t('showcase.worlds')}</PageTitle>
      <section
        aria-label={t('showcase.hall')}
        className="flex max-w-md flex-col gap-4 rounded-xl border bg-background p-5"
      >
        <div className="space-y-2">
          <AppLogo app="worlds" className="size-10" />
          <h2 className="font-semibold text-xl tracking-tight">
            {t('showcase.hall')}
          </h2>
          <p className="text-muted-foreground text-sm">{t('showcase.lead')}</p>
        </div>
        <Button className="self-start" onClick={() => setIsInHall(true)}>
          {t('showcase.open')}
        </Button>
      </section>
      <Button asChild variant="outline">
        <a href={WEBSITE} target="_blank" rel="noreferrer">
          {t('showcase.online')}
          <ArrowUpRight aria-hidden="true" />
        </a>
      </Button>
    </Page>
  );
}
