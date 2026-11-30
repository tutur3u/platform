'use client';

import { Copy } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { FadeIn, LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import {
  MEET_VANITY_MAX_LENGTH,
  validateVanitySlug,
} from '@tuturuuu/utils/meet-short-link-policy';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { useCallShortLinks } from './call-short-link-context';

const knownErrors = [
  'invalid_slug',
  'not_eligible',
  'rate_limited',
  'reserved_slug',
  'staff_only',
  'taken',
  'vanity_limit',
] as const;

export function CallShortLinkFields({
  shortLinks,
}: {
  shortLinks: NonNullable<ReturnType<typeof useCallShortLinks>>;
}) {
  const t = useTranslations('meet.call.short_link');
  const id = useId();
  const [slug, setSlug] = useState('');
  const [validationError, setValidationError] = useState<
    'invalid_slug' | 'reserved_slug'
  >();
  const { canCreate, create, current, query } = shortLinks;
  if (shortLinks.denied || query.data?.eligible === false) return null;
  if (query.data && !canCreate && !current) return null;
  if (query.isPending)
    return (
      // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
      <LoadingRegion srLabel={t('loading')} className="border-t pt-4">
        <Skeleton className="h-9 w-full" />
      </LoadingRegion>
    );
  if (query.isError && !query.data)
    return (
      <div className="flex items-center justify-between gap-2">
        <p role="alert" className="text-sm">
          {t('errors.unavailable')}
        </p>
        <Button
          variant="outline"
          type="button"
          onClick={() => void query.refetch()}
        >
          {t('retry')}
        </Button>
      </div>
    );

  const code =
    create.error && 'code' in create.error ? create.error.code : undefined;
  const mutationError = create.isError
    ? (knownErrors.find((value) => value === code) ?? 'unavailable')
    : undefined;
  const error = validationError ?? mutationError;
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy_failed'));
    }
  };
  const fields = (
    <section className="grid gap-3 border-t pt-4">
      {current ? (
        <div className="grid gap-1.5">
          <Label htmlFor={id}>{t('title')}</Label>
          <div className="flex min-w-0 gap-2">
            <Input
              id={id}
              value={current.url}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button
              aria-label={t('copy')}
              type="button"
              variant="outline"
              onClick={() => void copy(current.url)}
            >
              <Copy className="size-4" />
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={create.isPending}
          onClick={() => {
            setValidationError(undefined);
            create.mutate({ kind: 'generated' });
          }}
        >
          {create.isPending ? t('creating') : t('create')}
        </Button>
      )}
      {canCreate && query.data?.staff && (
        <form
          className="grid gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (create.isPending) return;
            const value = slug.trim();
            const invalid = validateVanitySlug(value);
            if (invalid) {
              setValidationError(
                invalid === 'reserved' ? 'reserved_slug' : 'invalid_slug'
              );
              return;
            }
            create.mutate(
              { kind: 'vanity', slug: value },
              { onSuccess: () => setSlug('') }
            );
          }}
        >
          <Label htmlFor={`${id}-slug`}>{t('custom')}</Label>
          <div className="flex min-w-0 gap-2">
            <Input
              id={`${id}-slug`}
              placeholder={t('placeholder')}
              maxLength={MEET_VANITY_MAX_LENGTH}
              value={slug}
              disabled={create.isPending}
              aria-invalid={!!error && slug.length > 0}
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={(event) => {
                setSlug(event.target.value.toLowerCase());
                setValidationError(undefined);
                create.reset();
              }}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={create.isPending || !slug.trim()}
            >
              {t('add_custom')}
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {t(`errors.${error}`)}
        </p>
      )}
    </section>
  );
  return <FadeIn>{fields}</FadeIn>;
}
