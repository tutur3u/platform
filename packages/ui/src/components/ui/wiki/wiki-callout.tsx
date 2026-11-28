'use client';

import {
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  TriangleAlert,
} from '@tuturuuu/icons';
import type { WikiCalloutKind } from '@tuturuuu/wiki-core/source';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

const calloutStyles: Record<
  WikiCalloutKind,
  { icon: typeof Info; frame: string; accent: string }
> = {
  note: { icon: Info, frame: 'border-info/40 bg-info/5', accent: 'text-info' },
  tip: {
    icon: Lightbulb,
    frame: 'border-success/40 bg-success/5',
    accent: 'text-success',
  },
  important: {
    icon: MessageSquareWarning,
    frame: 'border-primary/40 bg-primary/5',
    accent: 'text-primary',
  },
  warning: {
    icon: TriangleAlert,
    frame: 'border-warning/40 bg-warning/5',
    accent: 'text-warning',
  },
  caution: {
    icon: OctagonAlert,
    frame: 'border-destructive/40 bg-destructive/5',
    accent: 'text-destructive',
  },
};

export function isWikiCalloutKind(value: unknown): value is WikiCalloutKind {
  return typeof value === 'string' && value in calloutStyles;
}

export function WikiCallout({
  kind,
  children,
}: {
  kind: WikiCalloutKind;
  children: ReactNode;
}) {
  const t = useTranslations('wiki.callout');
  const style = calloutStyles[kind];
  const Icon = style.icon;
  return (
    <aside
      className={cn(
        'my-4 rounded-lg border-l-4 px-4 py-3 text-sm [&>p:last-child]:mb-0 [&>p]:my-1.5',
        style.frame
      )}
      data-callout={kind}
    >
      <p
        className={cn(
          'mt-0! mb-1! flex items-center gap-2 font-semibold',
          style.accent
        )}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        {t(kind)}
      </p>
      {children}
    </aside>
  );
}
