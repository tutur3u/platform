import { ArrowLeft } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Link } from '@/i18n/routing';
import { getTranslations } from 'next-intl/server';

export async function WikiHistoryHeader({
  title,
  href,
}: {
  title: string;
  href: string;
}) {
  const t = await getTranslations('wiki.history');
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-semibold text-2xl tracking-tight">
        {t('title', { title })}
      </h1>
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <Button asChild className="gap-2" size="sm" variant="ghost">
        <Link href={href}>
          <ArrowLeft aria-hidden className="size-4" />
          {t('back_to_page')}
        </Link>
      </Button>
    </header>
  );
}
