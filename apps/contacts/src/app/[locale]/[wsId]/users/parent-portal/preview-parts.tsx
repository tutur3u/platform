'use client';

import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/** One titled part of what the family reads. */
export function PreviewSection({
  children,
  title,
  value,
}: {
  children: ReactNode;
  title: string;
  value?: string | null;
}) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="font-medium">{title}</p>
        {value && <p className="text-muted-foreground text-xs">{value}</p>}
      </div>
      {children}
    </div>
  );
}

/** Text as it was written, or what the family reads when there is none. */
export function Written({
  empty,
  text,
}: {
  empty: string;
  text: string | null;
}) {
  return text ? (
    <p className="wrap-anywhere whitespace-pre-wrap">{text}</p>
  ) : (
    <p className="text-muted-foreground">{empty}</p>
  );
}

/** A label with its value, wrapping instead of cutting either off. */
export function Field({
  label,
  strong,
  value,
}: {
  label: string;
  strong?: boolean;
  value: string;
}) {
  return (
    <div
      className={`flex flex-wrap items-baseline justify-between gap-x-3 ${strong ? 'font-medium' : ''}`}
    >
      <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
      <dd className="wrap-anywhere tabular-nums">{value}</dd>
    </div>
  );
}

export function PreviewError({
  children,
  onRetry,
}: {
  children: ReactNode;
  onRetry: () => void;
}) {
  const t = useTranslations('parent-portal');
  return (
    <div className="flex flex-wrap items-center gap-2" role="alert">
      <p className="text-destructive text-xs">{children}</p>
      <Button onClick={onRetry} size="sm" variant="outline">
        {t('records.retry')}
      </Button>
    </div>
  );
}
