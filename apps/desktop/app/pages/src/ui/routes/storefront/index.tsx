import { useMutation } from '@tanstack/react-query';
import { ExternalLink, Store } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useId, useState } from 'react';
import { typedShop } from '../../../../../src/shared/apps/shop';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';

const DEMO = 'demo';

/** Opens a shop on the website by its name. Nothing that is typed here is kept, and the app makes the address. */
export function StorefrontView({ typed: first = '' }: { typed?: string }) {
  const { t } = useI18n();
  const [typed, setTyped] = useState(first);
  const field = useId();
  const says = useId();
  const open = useMutation({
    networkMode: 'always',
    async mutationFn(shop: string) {
      const answer = await call('apps.openShop', { shop });
      if (!answer.ok) throw new Error('Not opened');
    },
  });
  const found = typedShop(typed);
  const isWrong = found.is === 'no-name' || found.is === 'other-link';
  return (
    <Page className="space-y-6 pb-24 md:pb-24">
      <header className="space-y-2">
        <PageTitle>{t('storefront.title')}</PageTitle>
        <p className="max-w-2xl text-muted-foreground">
          {t('storefront.lead')}
        </p>
      </header>
      <form
        className="grid max-w-xl gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (found.is === 'shop' && !open.isPending) open.mutate(found.name);
        }}
      >
        <label htmlFor={field} className="font-medium text-sm">
          {t('storefront.field')}
        </label>
        <Input
          id={field}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={2_000}
          placeholder={t('storefront.example')}
          aria-describedby={says}
          aria-invalid={isWrong || undefined}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            open.reset();
          }}
        />
        <p
          id={says}
          role="status"
          className={`break-words text-sm ${isWrong ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {found.is === 'nothing'
            ? t('storefront.hint')
            : found.is === 'shop'
              ? t('storefront.opens', { name: found.name })
              : t(`storefront.${found.is}`)}
        </p>
        {open.isError && (
          <p role="alert" className="text-destructive text-sm">
            {t('storefront.failed')}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={found.is !== 'shop' || open.isPending}
          >
            <ExternalLink aria-hidden="true" />
            {t('storefront.open')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={open.isPending}
            onClick={() => open.mutate(DEMO)}
          >
            <Store aria-hidden="true" />
            {t('storefront.demo')}
          </Button>
        </div>
      </form>
    </Page>
  );
}
