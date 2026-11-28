import { ExternalLink, FileText, Lock, LogIn } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import {
  EDUFEST_PUBLIC_AGENDA_URL,
  type EdufestPrepView,
  edufestPrepLoginHref,
} from '@/lib/workshops/edufest-prep';

interface Props {
  locale: string;
  path: string;
  view: Extract<
    EdufestPrepView,
    { state: 'signed-out' | 'no-access' | 'empty' }
  >;
}

/** Gate states carry no space content: no titles, tree or body. */
export async function PrepGate({ locale, path, view }: Props) {
  const t = await getTranslations('workshop-prep');
  const copy = {
    'signed-out': {
      icon: LogIn,
      title: t('signed_out_title'),
      body: t('signed_out_body'),
    },
    'no-access': {
      icon: Lock,
      title: t('no_access_title'),
      body: t('no_access_body'),
    },
    empty: {
      icon: FileText,
      title: t('empty_title'),
      body: t('empty_body'),
    },
  }[view.state];
  const Icon = copy.icon;

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-xl flex-col items-center justify-center px-4 py-24 text-center">
      <div className="mb-6 flex size-12 items-center justify-center rounded-full border bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </div>
      <p className="mb-2 font-medium text-muted-foreground text-sm">
        {t('eyebrow')}
      </p>
      <h1 className="mb-3 font-semibold text-2xl tracking-tight md:text-3xl">
        {copy.title}
      </h1>
      <p className="mb-8 text-muted-foreground">{copy.body}</p>
      <div className="flex flex-col gap-3 sm:flex-row">
        {view.state === 'signed-out' && (
          <Button asChild>
            <Link href={edufestPrepLoginHref(locale, path)}>
              <LogIn className="mr-2 size-4" aria-hidden />
              {t('sign_in')}
            </Link>
          </Button>
        )}
        {view.state === 'no-access' && (
          <Button asChild variant="outline">
            <Link href={`/${locale}/logout`}>{t('switch_account')}</Link>
          </Button>
        )}
        <Button
          asChild
          variant={view.state === 'signed-out' ? 'outline' : 'default'}
        >
          <a href={EDUFEST_PUBLIC_AGENDA_URL}>
            {t('public_agenda')}
            <ExternalLink className="ml-2 size-4" aria-hidden />
          </a>
        </Button>
      </div>
    </main>
  );
}
